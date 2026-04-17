# Design: WhisperX, STT picker, Templates, BlockNote, Deep Analysis revamp

**Status:** Draft, awaiting user review
**Date:** 2026-04-17
**Author:** brainstorming session with Claude

## Overview

Seven related features land together because they share foundation work (word-level timestamps) and because the motivating UX — *click a Deep Analysis citation and jump to the exact spot in the transcript* — depends on the transcription pipeline producing word-level timing data.

1. Add WhisperX as the post-recording / imported-audio transcription + alignment pipeline, running on Apple Silicon via MLX (GPU + Neural Engine), not CPU.
2. Add a local speaker-diarization option that needs no HF token (Reverb Diarize) alongside the existing pyannote and AssemblyAI paths.
3. Show a compact STT model + language picker modal when the user clicks Record.
4. Add a Settings toggle `always_ask_model_before_recording` (default on) to control that modal.
5. Restore the summary-template picker (6 built-in JSON templates).
6. Restore the BlockNote rich-text editor for summary display/editing, which also fixes the broken-looking markdown rendering of today's quick summaries.
7. Rewrite the Deep Analysis tab to render `decisions`, `action_items`, `open_risks` as an accordion of expandable cards; each card's quote is clickable and scrolls the left-hand TranscriptPanel to that location with a brief highlight pulse.

## Non-goals

- Custom template creation UI. Users can drop JSON templates into an app resource folder, but there is no in-app editor.
- The old standalone `/notes/[id]` page. The BlockNote editor inside the meeting-details Summary panel covers the "notes editor" ask.
- Streaming WhisperX during live recording. Live path stays on `whisper-rs` with CoreML. WhisperX is batch-only (imports + post-recording backfill).
- Changing the cloud diarization provider or adding new cloud STT providers.
- Cross-panel reverse interaction (clicking a transcript line to highlight the related analysis card).
- Observability dashboards, automated perf benchmarks, multi-user template libraries.

## Architecture at a glance

No layer changes to the three-tier architecture. All seven features slot into existing layers:

- **Tauri Rust layer** — live recording stays on `whisper-rs` with Metal + CoreML. New Tauri commands surface installed-model listing and template metadata.
- **FastAPI Python backend** — new `whisperx_engine.py` sits alongside `stt_engine.py` and `assemblyai_engine.py` for post-recording and imported-audio use. Pluggable diarizer interface wraps pyannote, Reverb, and AssemblyAI.
- **Next.js frontend** — three new components (STT picker modal, restored template picker, restored BlockNote wrapper), one rewritten component (`DeepAnalysisPanel`), one new hook (`useTranscriptScroll`).

Shared data shape: `TranscriptSegment` gains optional `word_timestamps: Array<{word, start, end}>`. Old meetings without word-timestamps still render; Deep Analysis falls back to chunk-level scroll targets with approximate-match confidence.

## Section 1 — WhisperX transcription + pluggable diarization

### New module: `backend/app/whisperx_engine.py`

```python
async def transcribe_and_diarize(
    audio_path: Path,
    model_size: str = "large-v3",
    language: str | None = None,           # None -> auto-detect
    diarizer: Literal["pyannote", "reverb", "assemblyai"] = "pyannote",
    num_speakers: int | None = None,
    progress_cb: Callable[[str, float], None] | None = None,
) -> WhisperxResult
```

Returns a superset of `stt_engine.diarize_audio_file`'s shape: `segments[]` with per-segment `words[]` (start/end/word), and `speakers[]` with labels.

### Three swappable layers

1. **Transcription** — `mlx-whisper` runs on Apple M-series GPU + ANE. Models cached in `~/.cache/mlx-whisper/`. On non-Apple hardware, auto-fallback to `faster-whisper` on MPS/CPU (feature-detected at runtime; module imports cleanly either way).
2. **Alignment** — WhisperX's WAV2VEC2 forced-alignment, running on PyTorch MPS (Metal) when available, CPU fallback otherwise. Produces word-level start/end timestamps. Alignment model (~1GB per language) cached in `~/.cache/whisperx/`.
3. **Diarization** — common interface:
   ```python
   async def diarize(audio: Path, num_speakers: int | None) -> list[SpeakerSegment]
   ```
   Implementations:
   - `diarizers/pyannote.py` — existing code, moved under the interface.
   - `diarizers/reverb.py` — new. Wraps Rev.com's open-source diarization model (exact package name to be confirmed at implementation time from the Rev open-source repo). MIT-licensed, no HF token required, tuned on meeting-style English audio.
   - `diarizers/assemblyai.py` — existing cloud path adapted to the interface.

### New API endpoints

- `POST /api/transcribe/whisperx` — imported audio end-to-end. Body: `{file_url, model_size, language, diarizer, num_speakers}`. Returns `{job_id}` for progress polling.
- `POST /api/align/{meeting_id}` — backfill word-level timestamps on an existing meeting that was recorded with the live `whisper-rs` path. One-shot per meeting, ~1–2 minutes depending on length.

Existing endpoints keep working; no breaking changes.

### First-run UX

- Settings → Transcription tab gains a "Local WhisperX setup" card.
- Shows per-model download progress, disk usage, and a "Remove" button per cached model.
- HF_TOKEN input moves from `.env`-only into this card (persisted to OS keychain, not plaintext).
- Reverb is flagged with a green "No token required" badge.

### Fallback chain

- MLX unavailable (non-Apple silicon) → `faster-whisper` on MPS or CPU. Toast explains once per session.
- Alignment model fails to download → chunk-level segments still return, word-timestamps absent. Deep Analysis citations fall back to approximate-match confidence.
- Pyannote HF token missing → dropdown disables that option with tooltip, auto-selects Reverb.
- Reverb crashes on a specific file → chain through pyannote (if available) → AssemblyAI (if key set) → `Diarization unavailable` state with explicit breadcrumb.

### Explicit risk

`mlx-whisper` is Apple-silicon-only. The import must be lazy and guarded so cross-platform builds still work. `whisperx_engine.py` module imports fine everywhere; execution on non-Apple hardware raises a typed error that the UI handles.

## Section 2 — STT model picker modal + Settings toggle

### New component: `SttModelPickerModal.tsx`

Compact dialog: two fields (Model, Language), one checkbox (Remember for this session), two buttons (Cancel, Start recording).

Fields:
- **Model** dropdown, populated from a new Tauri command `list_installed_whisper_models()` — only shows models actually present locally. Subtext under each model: size on disk + rough speed estimate from a hard-coded table keyed on Apple-silicon generation. No runtime benchmarking.
- **Language** dropdown: common 10 on top (English, Spanish, French, German, Portuguese, Japanese, Mandarin, Hindi, Korean, Dutch), then "Other…" revealing the full list. Default: `Auto-detect`.
- **Remember for this session** checkbox — default checked. Flag lives in React context only, cleared on app restart.

Link at the bottom: "Manage models" → deep-links to Settings → Transcription tab.

### Opens when

- User clicks Record AND `always_ask_model_before_recording === true` AND session-remember flag is not set.
- Otherwise, recording starts immediately with `default_stt_model` + `default_stt_language`.

### Settings changes

Recording settings gain a "Model selection" section:

- **Toggle**: `Always ask model selection before recording` — default **on**.
- **Default model** dropdown (used when toggle is off).
- **Default language** dropdown (used when toggle is off).
- Changes apply immediately, no Save button (consistent with existing Recording settings).

### Wiring

`useRecordingStart` (existing hook) gets a prefix step: check toggle + session flag, then show or skip the modal. Modal resolves `Promise<{model, language} | null>`. `null` cancels with no side effects. Model + language flow into `invoke('start_recording', { model_name, language, ... })`. Rust side already accepts per-recording model config; adding `language` is a small addition.

### Edge cases

- Zero models installed → modal shows empty-state with a Settings link; Record button is disabled on the main page with hover tooltip.
- User cancels modal → no recording, no session-flag write.
- Settings changed while modal open → modal does not hot-reload; change takes effect next time modal opens.

## Section 3 — Summary templates restoration

### Scope

Restore all 6 built-in templates from commit `3b3e480`. **No custom-template editor yet.** Power users can drop JSON files into the app resources folder (the loader supports this); not documented prominently.

### Files restored

```
frontend/src-tauri/templates/
├── standard_meeting.json
├── daily_standup.json
├── project_sync.json
├── retrospective.json
├── sales_marketing_client_call.json
└── therapy_session.json          # renamed from psychatric_session.json (typo fix)

frontend/src-tauri/src/summary/
├── template_commands.rs          # api_list_templates, api_get_template_details, api_validate_template
└── templates/
    ├── mod.rs
    ├── defaults.rs
    ├── loader.rs
    └── types.rs
```

### Template format (unchanged)

```json
{
  "name": "Daily Standup",
  "description": "...",
  "sections": [
    {"title": "Summary", "instruction": "...", "format": "paragraph"},
    {
      "title": "Action Items",
      "instruction": "...",
      "format": "list",
      "item_format": "| Owner | Task | Due | ... |"
    }
  ]
}
```

### Frontend restoration

- `useTemplates.ts` reverts to the pre-trim version — fetches templates via Tauri, manages `selectedTemplate` state.
- `SummaryGeneratorButtonGroup.tsx` restores the template-picker dropdown next to the Generate button.
- `useSummaryGeneration.ts` loads full template via `api_get_template_details(id)` and renders its sections into the LLM system prompt (replacing the hardcoded single template currently used).

### Persistence

Selected template persists per-meeting. SQLite migration:

```sql
ALTER TABLE meetings ADD COLUMN template_id TEXT DEFAULT 'standard_meeting';
```

Migration runs on backend startup via the existing migration pattern in `database.py`.

### Explicit out of scope

- Custom template creation/edit UI.
- Template import/export.
- Per-user template library.

## Section 4 — BlockNote editor restoration

### The problem

`BlockNoteSummaryView.tsx` was gutted in commit `10eef27`. Summaries now render as raw HTML-from-markdown; tables break, nested lists misalign, action-item tables overflow. Restoring BlockNote fixes this without any markdown-renderer workaround.

### Dependencies re-added

```
@blocknote/core
@blocknote/react
@blocknote/shadcn
```

Pin to versions matching React 18 / Next 14.

### Files restored

```
frontend/src/components/BlockNoteEditor/
└── Editor.tsx     # BlockNote wrapper with shadcn theming
```

`BasicBlockNoteTest.tsx` (dev-only) is dropped — not restored.

### `BlockNoteSummaryView.tsx` — rewritten

Not a revert. Pre-removal version had SSR issues and aggressive re-render loops. Rewrite:

1. **Format detection** on first load:
   - `summary_json` present → load directly into BlockNote (lossless round-trip).
   - `markdown` string present → convert once via `blockNoteEditor.tryParseMarkdownToBlocks()`, cache result.
   - Legacy `Summary` object → convert to markdown first, then to blocks.
2. **Rich edit mode** — editor mounted inline; `onChange` debounced 300ms.
3. **On save** — serializes to both `summary_json` (lossless) and `markdown` (via `blocksToMarkdownLossy`). Backend already accepts both fields.

### Read vs. edit

- Default: editable (click to edit).
- Read-only for export/share surfaces — same component with `editable={false}`.

### Why save both formats

- `summary_json` for round-trip fidelity on reopen.
- `markdown` for export, copy-to-clipboard, and fallback rendering if BlockNote fails to load at runtime.

### BlockNote failure fallback

If BlockNote fails to load (rare: dep version drift), render `markdown` via `react-markdown` read-only. Error banner: *"Rich editor failed to load — showing read-only view."*

### Out of scope

- Collaborative editing (Yjs stays off).
- Image uploads.
- Slash commands / custom blocks.
- Restoring the standalone `/notes/[id]` page.

## Section 5 — Deep Analysis revamp

### Key insight

The backend LLM already emits the right schema: `decisions[]`, `action_items[]`, `open_risks[]`, `trust_flags[]`, each item with a `source_quote`, `confidence`, `confidence_rationale`. The current `DeepAnalysisPanel.tsx` ignores these fields and renders the older `summary / topics / next_steps / details` mapping. This is a frontend-only rewrite — no LLM changes.

### Component tree

```
components/analysis/
├── DeepAnalysisView.tsx          # unchanged — diarize → analyze flow
├── DeepAnalysisPanel.tsx         # REWRITTEN
├── cards/
│   ├── DecisionCard.tsx
│   ├── ActionItemCard.tsx
│   └── OpenRiskCard.tsx
└── QuoteBlock.tsx                # shared expandable quote + Jump button
```

### Layout (A1 — stacked accordion)

Three `<Accordion.Item>` sections, all **expanded by default**:

1. Decisions (N)
2. Action Items (N)
3. Open Risks (N)

Each section renders a list of cards. Clicking a section header collapses it. Counts are always visible in the header.

### Card structure

**Collapsed state** — every card shows:
- Title (decision text / action task / risk description)
- Attribution line: `made_by` / `owner + deadline` / `raised_by`
- Badges: confidence (`high/medium/low` → green/amber/gray) or severity (same mapping).

**Expanded state** adds:
- `<blockquote>` with the source quote, prefixed `[HH:MM:SS] Speaker:`.
- **Jump to transcript** button next to the quote. Whole quote area is also a click target.
- One-sentence `confidence_rationale`.
- Type-specific fields:
  - **Decision**: `decision_type` (explicit/emergent), `made_by`, `ratified_by`.
  - **Action Item**: `deadline`, `commitment_type` (volunteered/assigned/coordination), `depends_on` rendered as clickable chips `[A2]` that scroll within the panel to the dependency.
  - **Risk**: just quote + severity (schema carries no additional fields).

### Empty-state handling

- Zero items in a section → italic muted text "No decisions detected". Section does not auto-collapse — the absence is informative.
- Analysis not yet run → existing `DeepAnalysisView` "Start analysis" state persists unchanged.

### Null-quote handling

If `source_quote` is null or empty, the card renders without an expand affordance or jump button. Gray text: *"No source quote provided"*. Confidence badge remains visible.

### Styling

- Each section type gets a subtle colored left-border stripe on its cards: blue (decisions) / green (action items) / red (risks).
- Uses existing shadcn `Card` primitive; no custom component.

### What this section does NOT change

- The two-step diarize → analyze flow in `DeepAnalysisView`.
- Any backend LLM code, prompt, or schema.
- The existing `DeepAnalysisStreamingPanel` used during the `running` phase.

## Section 6 — Quote → transcript scroll mechanism

### New hook: `useTranscriptScroll`

```ts
scrollToQuote(quote: string, timestampHint?: number): MatchResult
```

Returns one of four confidence buckets: `exact | fuzzy | approximate | none`.

### Three-stage matching cascade

1. **Timestamped window search** (if timestamp hint present):
   - Narrow to segments within ±30s of the hint.
   - Fuzzy match within the window. Highest scorer wins if `score ≥ 0.7`.
   - Confidence: `exact` if score ≥ 0.95, else `fuzzy`.
2. **Full-transcript fuzzy fallback** (no timestamp, or window search failed):
   - `fuse.js` across all segments. Threshold `0.6`. Ties broken by earliest timestamp.
   - Confidence: `fuzzy` if score ≥ 0.8, else `approximate`.
3. **Degenerate fallback**:
   - `none` confidence. Toast: *"Couldn't locate this quote in the transcript"*. No scroll. Log for threshold tuning.

### Word-level precision when WhisperX data is present

When `word_timestamps[]` is populated on a segment, step 2 returns not just the segment but the **word range**. Highlight targets that word span. For meetings recorded before WhisperX (or where alignment wasn't run), jump to the whole segment — graceful degradation.

### Cross-panel wiring

```
meeting-details/page-content.tsx
        │
        │  useRef<TranscriptPanelHandle>
        ├────────────────────────────┐
        │                            │
  TranscriptPanel            DeepAnalysisView
  (exposes scrollToQuote     (bubbles onQuoteClick
   via useImperativeHandle)   via prop)
```

`TranscriptPanel` is wrapped in `forwardRef`, exposing:

```ts
interface TranscriptPanelHandle {
  scrollToQuote(quote: string, timestampHint?: number): MatchResult;
}
```

`page-content.tsx` creates the ref, passes `onQuoteClick` down to `DeepAnalysisView`, which threads it to each card's `QuoteBlock`. Card click calls `transcriptRef.current.scrollToQuote(...)` synchronously.

### Scroll + highlight

- `VirtualizedTranscriptView` has `react-virtuoso`'s `scrollToIndex`. Call with `align: 'center'`.
- Highlight: brief pulse.
  - Transient `data-highlight-id` attribute on the matched `<TranscriptLine>`.
  - CSS keyframe: `bg-yellow-200/60` → transparent over 2.5s.
  - In word-span mode, wrap the matched words in `<mark>` with the same fade.
  - Animation cleaned up from DOM after completion.

### Collapsed-transcript case

On narrow screens where TranscriptPanel may be collapsed, click flow:

1. Expand TranscriptPanel.
2. Wait `requestAnimationFrame` for layout.
3. Then scroll + highlight.

Uses the existing sidebar-style toggle.

### Testing buckets

1. **Unit** — `useTranscriptScroll` with synthetic transcripts + quotes + hints; assert confidence bucket. Cases: exact, paraphrase, typo, missing, timestamp-out-of-window.
2. **Integration** — Playwright fixture with known analysis output. Click each card, assert scroll + highlight DOM element.
3. **Manual QA** — real recorded meeting before shipping. Thresholds are empirical.

### Out of scope

- Reverse direction (transcript line → analysis card highlight).
- Multi-quote decisions (schema has one source quote per item).
- Permanent bookmarking of transcript lines.

## Section 7 — Error handling, testing, migrations, and rollout

### Error handling summary

| Failure | Behavior |
|---|---|
| `mlx-whisper` import fails (non-Apple silicon) | Fallback to `faster-whisper` on MPS/CPU. Toast once per session. |
| Alignment model download fails | Return chunk-level segments; word-timestamps absent. Toast suggests retry from Settings. |
| Pyannote HF token missing | Disable the option in dropdown with tooltip. Auto-select Reverb. |
| Reverb diarizer crashes | Chain to pyannote → AssemblyAI → "Diarization unavailable". Show explicit breadcrumb. |
| LLM returns malformed JSON | Existing `schema_validator.py` path handles. Unchanged. |
| BlockNote fails to load | Render `react-markdown` read-only with error banner. |
| No Whisper models installed | Record button disabled with tooltip. STT modal shows empty-state + Settings link. |
| Quote has no transcript match | Toast "Couldn't locate this quote". Card stays visible. Log for tuning. |

### Testing strategy

**Python backend**
- `test_whisperx_engine.py` — mock `mlx-whisper`, assert pipeline assembly + error paths + diarizer fallback chain.
- `test_diarizers_reverb.py` — fixture audio with known 2-speaker pattern.
- Follow existing `pytest` + `pytest-asyncio` conventions.
- Per user's global CLAUDE.md: reported bugs start with a reproducing test before any fix.

**Rust (`src-tauri`)**
- `templates/loader.rs` parsing + validation tests (restored from original).
- `list_installed_whisper_models()` with mocked filesystem.

**Frontend (Jest + React Testing Library)**
- `SttModelPickerModal` — default, empty-models, session-remember behavior.
- `DeepAnalysisPanel` — renders all three sections, empty states, expand/collapse, counts.
- `QuoteBlock` — click dispatch with correct args, null-quote no-affordance state.
- `useTranscriptScroll` — the four confidence buckets.

**E2E (existing Playwright harness)**
- Record → STT modal → select model → start recording (with mic mock).
- Generate summary with template → verify structured BlockNote render.
- Open Deep Analysis → click citation → assert scroll + highlight present.

**Manual QA before PR merge**
- Click-to-scroll on a real meeting, with and without WhisperX alignment.
- All 6 templates produce valid summaries.
- Model download + delete cycle in Settings.
- Recording with mic-only, system-only, and both.
- Import 60-minute audio file; verify progress reporting and final diarized transcript.

### Migrations

- **SQLite**: `ALTER TABLE meetings ADD COLUMN template_id TEXT DEFAULT 'standard_meeting'`.
- **New table**: `transcript_words (segment_id, word, start_ms, end_ms)`. Optional, only populated when WhisperX alignment ran. Old meetings have zero rows; UI handles empty gracefully.
- **Existing meetings**: unchanged. "Re-align this meeting" button in transcript panel → `POST /api/align/{meeting_id}` backfills `transcript_words`. Opt-in, one-shot.
- **Settings keys** (Tauri Store): `always_ask_model_before_recording` (bool, default `true`), `default_stt_model` (string, default `large-v3-turbo` — applies to the **live recording path** via `whisper-rs`), `default_stt_language` (string, default `auto`), `diarization_provider` (enum: `pyannote | reverb | assemblyai`, default `reverb` because it needs no token), `hf_token` (string, OS keychain, only required when `diarization_provider === 'pyannote'`). The **batch/import path** (`whisperx_engine.transcribe_and_diarize`) has its own independent default of `large-v3` in its function signature, used when a caller doesn't pass `model_size` explicitly.

### Telemetry

- Log quote-match confidence levels (aggregate, anonymous, per-meeting) to tune thresholds from real data.
- Log MLX fallback events to understand how many users need CPU path.
- **Never log transcript or quote content.** Privacy-first.

### Rollout order (Approach 1 — Foundation first)

1. WhisperX backend + Reverb diarizer + migrations (all invisible).
2. STT picker modal + Settings toggle (first user-visible ship).
3. Deep Analysis revamp + scroll-to-quote (headline feature).
4. Templates restoration.
5. BlockNote editor restoration.

Step 1 is a blocker for Step 3's word-level precision. Steps 2, 3, 4, 5 are independently mergeable in any order after Step 1.

## Open questions

None at this point. All seven sub-features have been nailed down through brainstorming. Any residual ambiguity surfaces during the implementation plan (next step), not here.
