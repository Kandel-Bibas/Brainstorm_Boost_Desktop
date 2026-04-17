# Changelog

## Unreleased

### Added
- WhisperX batch transcription pipeline (MLX-accelerated on Apple Silicon, falls back to faster-whisper elsewhere).
- Reverb open-source speaker diarizer (no HF token required) alongside existing pyannote and AssemblyAI options.
- Pluggable diarizer factory with automatic fallback chain (primary → reverb → pyannote → assemblyai).
- STT model + language picker modal when starting a recording.
- Settings toggle `Always ask model selection before recording` (default on) plus default model / language pickers.
- Session-remember for STT picker — "Remember for this session" checkbox suppresses repeat prompts until app restart.
- Restored summary template picker with 6 built-in templates (standard_meeting, daily_standup, project_sync, retrospective, sales_marketing_client_call, therapy_session).
- Restored BlockNote rich-text editor for summary display and editing (fixes broken markdown rendering).
- Rewrote Deep Analysis panel: Decisions, Action Items, Open Risks rendered as expandable accordion cards with clickable source quotes.
- Click a Deep Analysis citation → transcript panel scrolls to the matched segment and pulses briefly. Uses word-level timestamps when WhisperX alignment is present; falls back to chunk-level fuzzy matching otherwise.
- New database columns: `meetings.template_id` (default `standard_meeting`), new table `transcript_words` for word-level timestamp backfill.
- New API endpoints: `POST /api/transcribe/whisperx` (imported-audio async job), `POST /api/align/{meeting_id}` (word-timestamp backfill for existing meetings).
- New Tauri command: `list_installed_whisper_models`.

### Changed
- `start_recording` Tauri command now accepts optional `model_name` and `language` parameters.
- Record button disables with an explanatory tooltip when no Whisper models are installed locally.

### Notes
- Apple Silicon recommended for WhisperX import-audio speed (MLX). Non-Apple hosts auto-fall-back to faster-whisper.
- Pyannote diarization still requires `HF_TOKEN`. Reverb is the friction-free default for new users.
- First-run downloads: the alignment model (~1GB per language) is fetched lazily on first use.
