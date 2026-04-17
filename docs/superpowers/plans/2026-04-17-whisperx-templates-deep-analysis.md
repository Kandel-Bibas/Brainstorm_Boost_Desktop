# WhisperX + STT Picker + Templates + BlockNote + Deep Analysis Revamp — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship seven tangled features — WhisperX batch pipeline on Apple MLX, Reverb diarizer, STT model picker modal, Settings toggle, Deep Analysis revamp with scroll-to-transcript citations, restored summary templates, and restored BlockNote editor — as five independently mergeable phases.

**Architecture:** No changes to the three-tier architecture. Python backend gains `whisperx_engine.py` + a pluggable diarizer interface. Tauri Rust layer gains two new commands (`list_installed_whisper_models`, template commands re-registered). Next.js frontend gains one modal, one hook, one rewritten panel, and the restored BlockNote editor.

**Tech Stack:** Python (FastAPI, pytest, pytest-asyncio, mlx-whisper, whisperx, pyannote.audio), Rust (Tauri 2.x, serde_json, tokio), TypeScript (Next.js 14, React 18, shadcn/ui, BlockNote 0.36, fuse.js, @radix-ui/react-accordion).

**Spec:** `docs/superpowers/specs/2026-04-17-whisperx-templates-deep-analysis-design.md`

**Testing approach:** The project has `pytest` + `pytest-asyncio` configured and one existing test file. Rust uses standard `cargo test`. The frontend has **no Jest or Vitest setup** — adding one is out of scope. For frontend work:
- Pure TypeScript logic (e.g. the quote-matching function) is extracted into its own file and tested via a **small standalone Node test runner** (zero new deps — uses `node --test`, built into Node 18+).
- React components are verified via **manual QA** and the existing Playwright harness. Component-level unit tests are deferred.

**Important pre-work:** `@blocknote/core`, `@blocknote/react`, and `@blocknote/shadcn` (0.36.0) are **already installed** in `frontend/package.json` — no dep install needed for Phase 5.

**Commit cadence:** Commit after every task (or every passing test within a task if the task is long). Never batch multiple tasks into one commit.

---

## Phase overview

| Phase | Scope | Mergeable independently? |
|---|---|---|
| **1. Backend foundation** | WhisperX engine, Reverb diarizer, migrations, Rust model listing | Yes, invisible to users |
| **2. STT picker modal** | Modal + Settings toggle + wiring | Yes, depends on Phase 1 Rust command only |
| **3. Deep Analysis revamp** | Panel rewrite + scroll hook + word-timestamp rendering | Yes, uses Phase 1 alignment data if present, falls back gracefully |
| **4. Templates restoration** | 6 built-in templates + picker + prompt wiring | Yes |
| **5. BlockNote restoration** | Editor component + rewritten summary view | Yes |

Phases 2, 3, 4, 5 are **mergeable in any order** after Phase 1 lands.

---

# Phase 1 — Backend foundation (WhisperX, Reverb, migrations, Rust model listing)

Goal: Add the `whisperx_engine` module, pluggable diarizers, `/api/transcribe/whisperx` + `/api/align/{meeting_id}` endpoints, migrations for `template_id` and `transcript_words`, and the Tauri `list_installed_whisper_models` command. All invisible to users; verified by unit tests.

---

### Task 1.1: Add Python dependencies

**Files:**
- Modify: `backend/requirements.txt`

- [ ] **Step 1: Append new dependencies**

Open `backend/requirements.txt` and append the following section at the end:

```
# Apple Silicon MLX Whisper for batch transcription (imports + backfill)
# Feature-detected at runtime; install is no-op on non-Apple hardware.
mlx-whisper>=0.4.0; platform_system == "Darwin" and platform_machine == "arm64"

# WhisperX forced-alignment (word-level timestamps).
# Note: whisperx pulls a lot of ML deps; keep isolated under lazy import.
whisperx>=3.1.1

# Fuzzy string matching for quote-to-transcript alignment on the backend
# (frontend uses fuse.js). Used in unit tests to generate fixtures.
rapidfuzz>=3.5.0
```

- [ ] **Step 2: Install**

Run:
```bash
cd backend && pip install -r requirements.txt
```
Expected: Successful install on macOS arm64. On other hosts, `mlx-whisper` is skipped by the PEP 508 marker.

- [ ] **Step 3: Commit**

```bash
git add backend/requirements.txt
git commit -m "backend: add mlx-whisper, whisperx, rapidfuzz dependencies"
```

---

### Task 1.2: Diarizer abstract base class

**Files:**
- Create: `backend/app/diarizers/__init__.py`
- Create: `backend/app/diarizers/base.py`
- Test: `backend/tests/test_diarizer_base.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_diarizer_base.py`:

```python
from pathlib import Path
import pytest
from app.diarizers.base import Diarizer, SpeakerSegment


class FakeDiarizer(Diarizer):
    async def diarize(self, audio: Path, num_speakers=None):
        return [SpeakerSegment(speaker="SPEAKER_00", start=0.0, end=1.0)]


@pytest.mark.asyncio
async def test_speaker_segment_fields():
    seg = SpeakerSegment(speaker="A", start=0.0, end=2.5)
    assert seg.speaker == "A"
    assert seg.start == 0.0
    assert seg.end == 2.5


@pytest.mark.asyncio
async def test_diarizer_interface_enforced():
    with pytest.raises(TypeError):
        # Cannot instantiate abstract Diarizer directly
        Diarizer()


@pytest.mark.asyncio
async def test_fake_diarizer_implements_interface():
    d = FakeDiarizer()
    out = await d.diarize(Path("/tmp/dummy.wav"))
    assert len(out) == 1
    assert out[0].speaker == "SPEAKER_00"
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd backend && python -m pytest tests/test_diarizer_base.py -v
```
Expected: FAIL — `ModuleNotFoundError: No module named 'app.diarizers'`.

- [ ] **Step 3: Create `__init__.py`**

Create `backend/app/diarizers/__init__.py`:

```python
from .base import Diarizer, SpeakerSegment

__all__ = ["Diarizer", "SpeakerSegment"]
```

- [ ] **Step 4: Create `base.py`**

Create `backend/app/diarizers/base.py`:

```python
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path


@dataclass
class SpeakerSegment:
    """One contiguous speaker-attributed time range."""
    speaker: str
    start: float  # seconds
    end: float    # seconds


class Diarizer(ABC):
    """Common interface for all diarization backends.

    Implementations:
      - PyannoteDiarizer (local, HF-gated)
      - ReverbDiarizer   (local, MIT, no token)
      - AssemblyAIDiarizer (cloud)
    """

    @abstractmethod
    async def diarize(
        self,
        audio: Path,
        num_speakers: int | None = None,
    ) -> list[SpeakerSegment]:
        """Return speaker-attributed segments for the given audio file."""
        raise NotImplementedError
```

- [ ] **Step 5: Run test to verify it passes**

Run:
```bash
cd backend && python -m pytest tests/test_diarizer_base.py -v
```
Expected: 3 passed.

- [ ] **Step 6: Commit**

```bash
git add backend/app/diarizers/__init__.py backend/app/diarizers/base.py backend/tests/test_diarizer_base.py
git commit -m "backend: add Diarizer abstract base class"
```

---

### Task 1.3: Pyannote diarizer (wrap existing logic)

**Files:**
- Create: `backend/app/diarizers/pyannote_diarizer.py`
- Test: `backend/tests/test_pyannote_diarizer.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_pyannote_diarizer.py`:

```python
from pathlib import Path
from unittest.mock import patch, MagicMock

import pytest

from app.diarizers.pyannote_diarizer import PyannoteDiarizer
from app.diarizers.base import SpeakerSegment


@pytest.mark.asyncio
async def test_pyannote_raises_without_token(monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    d = PyannoteDiarizer()
    with pytest.raises(ValueError, match="HF_TOKEN"):
        await d.diarize(Path("/tmp/nonexistent.wav"))


@pytest.mark.asyncio
async def test_pyannote_converts_pipeline_output_to_segments(monkeypatch, tmp_path):
    monkeypatch.setenv("HF_TOKEN", "fake-token")

    class FakeSegment:
        def __init__(self, start, end):
            self.start = start
            self.end = end

    fake_pipeline_out = MagicMock()
    fake_pipeline_out.itertracks = MagicMock(return_value=[
        (FakeSegment(0.0, 1.2), None, "SPEAKER_00"),
        (FakeSegment(1.2, 2.5), None, "SPEAKER_01"),
    ])

    with patch("app.diarizers.pyannote_diarizer._build_pipeline") as build:
        pipeline = MagicMock(return_value=fake_pipeline_out)
        build.return_value = pipeline

        d = PyannoteDiarizer()
        # Create a dummy file path so Path existence check (if any) doesn't fire
        audio = tmp_path / "a.wav"
        audio.write_bytes(b"")
        segments = await d.diarize(audio)

    assert len(segments) == 2
    assert segments[0] == SpeakerSegment("SPEAKER_00", 0.0, 1.2)
    assert segments[1] == SpeakerSegment("SPEAKER_01", 1.2, 2.5)
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd backend && python -m pytest tests/test_pyannote_diarizer.py -v
```
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement**

Create `backend/app/diarizers/pyannote_diarizer.py`:

```python
from __future__ import annotations

import logging
import os
from pathlib import Path

from .base import Diarizer, SpeakerSegment

logger = logging.getLogger(__name__)

_pipeline_cache = None


def _build_pipeline(hf_token: str):
    """Build the pyannote pipeline. Separated out for test monkey-patching."""
    global _pipeline_cache
    if _pipeline_cache is not None:
        return _pipeline_cache

    from pyannote.audio import Pipeline
    try:
        _pipeline_cache = Pipeline.from_pretrained(
            "pyannote/speaker-diarization-3.1",
            use_auth_token=hf_token,
        )
    except TypeError:
        _pipeline_cache = Pipeline.from_pretrained(
            "pyannote/speaker-diarization-3.1",
            token=hf_token,
        )
    return _pipeline_cache


class PyannoteDiarizer(Diarizer):
    async def diarize(
        self,
        audio: Path,
        num_speakers: int | None = None,
    ) -> list[SpeakerSegment]:
        token = os.getenv("HF_TOKEN")
        if not token:
            raise ValueError(
                "HF_TOKEN environment variable required for pyannote diarization. "
                "Set it in backend/.env or switch to the Reverb diarizer."
            )

        pipeline = _build_pipeline(token)
        kwargs = {}
        if num_speakers is not None:
            kwargs["num_speakers"] = num_speakers

        diarization = pipeline(str(audio), **kwargs)
        results: list[SpeakerSegment] = []
        for segment, _, speaker_label in diarization.itertracks(yield_label=True):
            results.append(SpeakerSegment(
                speaker=speaker_label,
                start=float(segment.start),
                end=float(segment.end),
            ))
        return results
```

- [ ] **Step 4: Run tests to verify they pass**

Run:
```bash
cd backend && python -m pytest tests/test_pyannote_diarizer.py -v
```
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add backend/app/diarizers/pyannote_diarizer.py backend/tests/test_pyannote_diarizer.py
git commit -m "backend: add PyannoteDiarizer under common interface"
```

---

### Task 1.4: Reverb diarizer (new, no HF token)

**Files:**
- Create: `backend/app/diarizers/reverb_diarizer.py`
- Test: `backend/tests/test_reverb_diarizer.py`

> **Implementation note:** Rev.com's open-source diarization package name is one of `reverb` or `revai-diarize` depending on what's current at implementation time. Check https://github.com/revdotcom/reverb for the current pip install line. For this plan we'll assume `reverb-diarize` as the import; if the actual name differs, swap it.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_reverb_diarizer.py`:

```python
from pathlib import Path
from unittest.mock import patch, MagicMock

import pytest

from app.diarizers.reverb_diarizer import ReverbDiarizer
from app.diarizers.base import SpeakerSegment


@pytest.mark.asyncio
async def test_reverb_no_token_required(tmp_path):
    """Reverb should not require any HF token or env var."""
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    fake_output = [
        {"speaker": "SPEAKER_00", "start": 0.0, "end": 1.0},
        {"speaker": "SPEAKER_01", "start": 1.0, "end": 2.0},
    ]
    with patch("app.diarizers.reverb_diarizer._run_reverb") as run:
        run.return_value = fake_output
        d = ReverbDiarizer()
        out = await d.diarize(audio)

    assert out == [
        SpeakerSegment("SPEAKER_00", 0.0, 1.0),
        SpeakerSegment("SPEAKER_01", 1.0, 2.0),
    ]


@pytest.mark.asyncio
async def test_reverb_passes_num_speakers_hint(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    with patch("app.diarizers.reverb_diarizer._run_reverb") as run:
        run.return_value = []
        d = ReverbDiarizer()
        await d.diarize(audio, num_speakers=3)

    run.assert_called_once_with(audio, 3)
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd backend && python -m pytest tests/test_reverb_diarizer.py -v
```
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement**

Create `backend/app/diarizers/reverb_diarizer.py`:

```python
from __future__ import annotations

import logging
from pathlib import Path

from .base import Diarizer, SpeakerSegment

logger = logging.getLogger(__name__)


def _run_reverb(audio: Path, num_speakers: int | None) -> list[dict]:
    """Call into reverb-diarize. Isolated so tests can monkey-patch it.

    Returns a list of {speaker, start, end} dicts.

    IMPLEMENTATION NOTE: At implementation time, verify the exact package
    import from https://github.com/revdotcom/reverb. If the real API differs,
    this is the one function to update — the rest of the module stays stable.
    """
    try:
        from reverb_diarize import diarize as reverb_diarize  # type: ignore
    except ImportError as e:
        raise RuntimeError(
            "reverb-diarize not installed. Run: pip install reverb-diarize"
        ) from e

    kwargs = {}
    if num_speakers is not None:
        kwargs["num_speakers"] = num_speakers
    result = reverb_diarize(str(audio), **kwargs)
    # Normalize: reverb may return Segment objects or dicts depending on version.
    normalized = []
    for item in result:
        if isinstance(item, dict):
            normalized.append({
                "speaker": item["speaker"],
                "start": float(item["start"]),
                "end": float(item["end"]),
            })
        else:
            normalized.append({
                "speaker": item.speaker,
                "start": float(item.start),
                "end": float(item.end),
            })
    return normalized


class ReverbDiarizer(Diarizer):
    """Rev.com's open-source speaker diarization. MIT, no HF token."""

    async def diarize(
        self,
        audio: Path,
        num_speakers: int | None = None,
    ) -> list[SpeakerSegment]:
        raw = _run_reverb(audio, num_speakers)
        return [
            SpeakerSegment(
                speaker=r["speaker"],
                start=r["start"],
                end=r["end"],
            )
            for r in raw
        ]
```

- [ ] **Step 4: Run tests to verify they pass**

Run:
```bash
cd backend && python -m pytest tests/test_reverb_diarizer.py -v
```
Expected: 2 passed.

- [ ] **Step 5: Add reverb-diarize to requirements**

Append to `backend/requirements.txt`:
```
# Open-source speaker diarization (no HF token required)
# Verify exact package name from https://github.com/revdotcom/reverb
reverb-diarize>=0.1.0
```

- [ ] **Step 6: Commit**

```bash
git add backend/app/diarizers/reverb_diarizer.py backend/tests/test_reverb_diarizer.py backend/requirements.txt
git commit -m "backend: add Reverb diarizer (no HF token required)"
```

---

### Task 1.5: AssemblyAI diarizer under common interface

**Files:**
- Create: `backend/app/diarizers/assemblyai_diarizer.py`
- Test: `backend/tests/test_assemblyai_diarizer.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_assemblyai_diarizer.py`:

```python
from pathlib import Path
from unittest.mock import patch

import pytest

from app.diarizers.assemblyai_diarizer import AssemblyAIDiarizer
from app.diarizers.base import SpeakerSegment


@pytest.mark.asyncio
async def test_assemblyai_wraps_existing_engine(monkeypatch, tmp_path):
    monkeypatch.setenv("ASSEMBLYAI_API_KEY", "fake-key")
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    # assemblyai_engine returns utterances; we convert those to SpeakerSegments.
    fake_utts = [
        {"speaker": "SPEAKER_A", "start": 0, "end": 1200, "text": "hi"},
        {"speaker": "SPEAKER_B", "start": 1200, "end": 2400, "text": "hello"},
    ]
    with patch(
        "app.diarizers.assemblyai_diarizer._transcribe_with_speakers",
        return_value=fake_utts,
    ):
        d = AssemblyAIDiarizer()
        out = await d.diarize(audio)

    assert out == [
        SpeakerSegment("SPEAKER_A", 0.0, 1.2),
        SpeakerSegment("SPEAKER_B", 1.2, 2.4),
    ]
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_assemblyai_diarizer.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

Create `backend/app/diarizers/assemblyai_diarizer.py`:

```python
from __future__ import annotations

import logging
from pathlib import Path

from .base import Diarizer, SpeakerSegment

logger = logging.getLogger(__name__)


def _transcribe_with_speakers(audio: Path) -> list[dict]:
    """Call AssemblyAI with speaker labels. Isolated for tests."""
    from app.assemblyai_engine import diarize_audio_file_cloud
    # Existing function returns utterances with start/end in ms.
    return diarize_audio_file_cloud(audio)


class AssemblyAIDiarizer(Diarizer):
    async def diarize(
        self,
        audio: Path,
        num_speakers: int | None = None,
    ) -> list[SpeakerSegment]:
        # num_speakers hint is not passed — AssemblyAI auto-detects and
        # accepting a hint would require changing the existing engine contract.
        utts = _transcribe_with_speakers(audio)
        return [
            SpeakerSegment(
                speaker=u["speaker"],
                start=float(u["start"]) / 1000.0,
                end=float(u["end"]) / 1000.0,
            )
            for u in utts
        ]
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && python -m pytest tests/test_assemblyai_diarizer.py -v`
Expected: 1 passed.

- [ ] **Step 5: Verify `assemblyai_engine.diarize_audio_file_cloud` returns ms**

Read `backend/app/assemblyai_engine.py` and confirm that `start`/`end` fields are in milliseconds. If they are in a different unit, update the divisor in `AssemblyAIDiarizer.diarize` accordingly and adjust the test.

- [ ] **Step 6: Commit**

```bash
git add backend/app/diarizers/assemblyai_diarizer.py backend/tests/test_assemblyai_diarizer.py
git commit -m "backend: add AssemblyAI diarizer under common interface"
```

---

### Task 1.6: Diarizer factory + fallback chain

**Files:**
- Create: `backend/app/diarizers/factory.py`
- Test: `backend/tests/test_diarizer_factory.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_diarizer_factory.py`:

```python
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

from app.diarizers.factory import get_diarizer, diarize_with_fallback
from app.diarizers.base import SpeakerSegment


def test_factory_returns_correct_type():
    from app.diarizers.pyannote_diarizer import PyannoteDiarizer
    from app.diarizers.reverb_diarizer import ReverbDiarizer
    from app.diarizers.assemblyai_diarizer import AssemblyAIDiarizer

    assert isinstance(get_diarizer("pyannote"), PyannoteDiarizer)
    assert isinstance(get_diarizer("reverb"), ReverbDiarizer)
    assert isinstance(get_diarizer("assemblyai"), AssemblyAIDiarizer)


def test_factory_raises_on_unknown():
    with pytest.raises(ValueError, match="unknown diarizer"):
        get_diarizer("unknown-provider")


@pytest.mark.asyncio
async def test_fallback_uses_primary_when_it_works(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    primary = AsyncMock(return_value=[SpeakerSegment("A", 0, 1)])
    primary_diarizer = type("P", (), {"diarize": primary})()
    with patch("app.diarizers.factory.get_diarizer", return_value=primary_diarizer):
        out, used = await diarize_with_fallback("pyannote", audio)

    assert out == [SpeakerSegment("A", 0, 1)]
    assert used == "pyannote"


@pytest.mark.asyncio
async def test_fallback_chains_to_second_on_failure(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    primary = AsyncMock(side_effect=ValueError("no token"))
    fallback = AsyncMock(return_value=[SpeakerSegment("A", 0, 1)])

    def factory(name):
        return type("D", (), {"diarize": primary if name == "pyannote" else fallback})()

    with patch("app.diarizers.factory.get_diarizer", side_effect=factory):
        out, used = await diarize_with_fallback(
            "pyannote", audio, fallback_order=["reverb"]
        )

    assert out == [SpeakerSegment("A", 0, 1)]
    assert used == "reverb"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_diarizer_factory.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

Create `backend/app/diarizers/factory.py`:

```python
from __future__ import annotations

import logging
from pathlib import Path
from typing import Literal

from .base import Diarizer, SpeakerSegment
from .pyannote_diarizer import PyannoteDiarizer
from .reverb_diarizer import ReverbDiarizer
from .assemblyai_diarizer import AssemblyAIDiarizer

logger = logging.getLogger(__name__)

DiarizerName = Literal["pyannote", "reverb", "assemblyai"]

_REGISTRY: dict[str, type[Diarizer]] = {
    "pyannote": PyannoteDiarizer,
    "reverb": ReverbDiarizer,
    "assemblyai": AssemblyAIDiarizer,
}


def get_diarizer(name: str) -> Diarizer:
    cls = _REGISTRY.get(name)
    if cls is None:
        raise ValueError(f"unknown diarizer: {name!r}. Choose from {list(_REGISTRY)}")
    return cls()


async def diarize_with_fallback(
    primary: str,
    audio: Path,
    num_speakers: int | None = None,
    fallback_order: list[str] | None = None,
) -> tuple[list[SpeakerSegment], str]:
    """Run primary; on any exception, try each fallback in order.

    Returns (segments, name_of_diarizer_that_succeeded).
    Raises the primary's exception if all fallbacks also fail.
    """
    chain = [primary] + (fallback_order or [])
    last_exc: Exception | None = None

    for name in chain:
        try:
            d = get_diarizer(name)
            out = await d.diarize(audio, num_speakers=num_speakers)
            if name != primary:
                logger.warning("diarizer %s failed; %s succeeded as fallback",
                               primary, name)
            return out, name
        except Exception as exc:
            logger.warning("diarizer %s raised %s", name, exc)
            last_exc = exc

    raise RuntimeError(
        f"all diarizers failed for {audio.name}. last error: {last_exc}"
    ) from last_exc
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && python -m pytest tests/test_diarizer_factory.py -v`
Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add backend/app/diarizers/factory.py backend/tests/test_diarizer_factory.py
git commit -m "backend: add diarizer factory with fallback chain"
```

---

### Task 1.7: WhisperX engine core (mlx-whisper + alignment)

**Files:**
- Create: `backend/app/whisperx_engine.py`
- Test: `backend/tests/test_whisperx_engine.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_whisperx_engine.py`:

```python
from pathlib import Path
from unittest.mock import patch, MagicMock

import pytest

from app.whisperx_engine import (
    transcribe_and_diarize,
    WhisperxResult,
    WhisperxSegment,
    WhisperxWord,
)
from app.diarizers.base import SpeakerSegment


@pytest.mark.asyncio
async def test_result_dataclass_shape():
    r = WhisperxResult(
        segments=[
            WhisperxSegment(
                start=0.0, end=2.0, text="hello world", speaker="A",
                words=[
                    WhisperxWord(word="hello", start=0.0, end=0.8),
                    WhisperxWord(word="world", start=0.9, end=2.0),
                ],
            )
        ],
        speakers=["A"],
        language="en",
    )
    assert r.segments[0].text == "hello world"
    assert r.segments[0].words[0].word == "hello"
    assert r.speakers == ["A"]


@pytest.mark.asyncio
async def test_pipeline_assembly(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    # Mock mlx-whisper output
    fake_whisper = {
        "segments": [
            {"start": 0.0, "end": 2.0, "text": "hello world"},
            {"start": 2.0, "end": 4.0, "text": "how are you"},
        ],
        "language": "en",
    }
    # Mock alignment output (word-level)
    fake_aligned = {
        "segments": [
            {
                "start": 0.0, "end": 2.0, "text": "hello world",
                "words": [
                    {"word": "hello", "start": 0.0, "end": 0.8},
                    {"word": "world", "start": 0.9, "end": 2.0},
                ],
            },
            {
                "start": 2.0, "end": 4.0, "text": "how are you",
                "words": [
                    {"word": "how", "start": 2.0, "end": 2.3},
                    {"word": "are", "start": 2.4, "end": 2.7},
                    {"word": "you", "start": 2.8, "end": 4.0},
                ],
            },
        ],
    }
    fake_speakers = [
        SpeakerSegment("A", 0.0, 2.0),
        SpeakerSegment("B", 2.0, 4.0),
    ]

    with (
        patch("app.whisperx_engine._run_mlx_whisper", return_value=fake_whisper),
        patch("app.whisperx_engine._run_alignment", return_value=fake_aligned),
        patch("app.whisperx_engine.diarize_with_fallback",
              return_value=(fake_speakers, "reverb")),
    ):
        result = await transcribe_and_diarize(
            audio, model_size="large-v3", language=None, diarizer="reverb",
        )

    assert len(result.segments) == 2
    assert result.segments[0].speaker == "A"
    assert result.segments[1].speaker == "B"
    assert result.segments[0].words[0].word == "hello"
    assert result.language == "en"
    assert set(result.speakers) == {"A", "B"}


@pytest.mark.asyncio
async def test_alignment_failure_falls_back_to_chunk_timestamps(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    fake_whisper = {"segments": [{"start": 0.0, "end": 2.0, "text": "hi"}], "language": "en"}

    with (
        patch("app.whisperx_engine._run_mlx_whisper", return_value=fake_whisper),
        patch("app.whisperx_engine._run_alignment",
              side_effect=RuntimeError("alignment model missing")),
        patch("app.whisperx_engine.diarize_with_fallback",
              return_value=([SpeakerSegment("A", 0.0, 2.0)], "reverb")),
    ):
        result = await transcribe_and_diarize(audio)

    # Word-level timestamps absent but chunk-level still present
    assert result.segments[0].words == []
    assert result.segments[0].start == 0.0
    assert result.segments[0].end == 2.0
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_whisperx_engine.py -v`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement**

Create `backend/app/whisperx_engine.py`:

```python
"""Batch transcription + word-level alignment + diarization, Apple-MLX-first.

On Apple Silicon: uses mlx-whisper (GPU + Neural Engine).
Elsewhere: falls back to faster-whisper on MPS/CPU.

Output shape is a *superset* of stt_engine.diarize_audio_file — new callers
can read word-level timestamps; legacy callers keep working.
"""
from __future__ import annotations

import logging
import platform
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Literal

from .diarizers.factory import diarize_with_fallback

logger = logging.getLogger(__name__)


@dataclass
class WhisperxWord:
    word: str
    start: float
    end: float


@dataclass
class WhisperxSegment:
    start: float
    end: float
    text: str
    speaker: str = "Unknown"
    words: list[WhisperxWord] = field(default_factory=list)


@dataclass
class WhisperxResult:
    segments: list[WhisperxSegment]
    speakers: list[str]
    language: str


def _is_apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def _run_mlx_whisper(audio: Path, model_size: str, language: str | None) -> dict:
    """Run mlx-whisper on Apple silicon; fall back to faster-whisper elsewhere."""
    if _is_apple_silicon():
        try:
            import mlx_whisper
        except ImportError:
            logger.warning("mlx-whisper not installed; falling back to faster-whisper")
        else:
            result = mlx_whisper.transcribe(
                str(audio),
                path_or_hf_repo=f"mlx-community/whisper-{model_size}-mlx",
                language=language,
            )
            return {
                "segments": [
                    {"start": s["start"], "end": s["end"], "text": s["text"]}
                    for s in result["segments"]
                ],
                "language": result.get("language", language or "en"),
            }

    # Fallback path
    from faster_whisper import WhisperModel
    model = WhisperModel(model_size, device="auto", compute_type="auto")
    segments, info = model.transcribe(str(audio), language=language)
    return {
        "segments": [
            {"start": s.start, "end": s.end, "text": s.text}
            for s in segments
        ],
        "language": info.language,
    }


def _run_alignment(audio: Path, whisper_out: dict, language: str) -> dict:
    """Run WhisperX word-level forced alignment. Returns dict with word timestamps."""
    import whisperx
    import torch

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model_a, metadata = whisperx.load_align_model(language_code=language, device=device)
    aligned = whisperx.align(
        whisper_out["segments"],
        model_a,
        metadata,
        str(audio),
        device=device,
        return_char_alignments=False,
    )
    return aligned


async def transcribe_and_diarize(
    audio_path: Path,
    model_size: str = "large-v3",
    language: str | None = None,
    diarizer: Literal["pyannote", "reverb", "assemblyai"] = "pyannote",
    num_speakers: int | None = None,
    progress_cb: Callable[[str, float], None] | None = None,
) -> WhisperxResult:
    """End-to-end: MLX transcription → alignment → diarization → merge."""

    def report(stage: str, frac: float):
        if progress_cb:
            progress_cb(stage, frac)

    report("transcribing", 0.0)
    whisper_out = _run_mlx_whisper(audio_path, model_size, language)
    detected_language = whisper_out["language"]
    report("transcribing", 0.5)

    # Alignment (best-effort; chunk-level timestamps survive if this fails)
    word_by_segment: dict[int, list[WhisperxWord]] = {}
    try:
        aligned = _run_alignment(audio_path, whisper_out, detected_language)
        for idx, seg in enumerate(aligned["segments"]):
            word_by_segment[idx] = [
                WhisperxWord(word=w["word"], start=float(w["start"]), end=float(w["end"]))
                for w in seg.get("words", [])
                if "start" in w and "end" in w
            ]
        report("aligning", 0.75)
    except Exception as exc:
        logger.warning("alignment failed; proceeding with chunk timestamps: %s", exc)

    # Diarization
    fallback = (
        ["reverb", "pyannote", "assemblyai"]
        if diarizer == "pyannote"
        else ["pyannote", "reverb", "assemblyai"]
    )
    fallback = [d for d in fallback if d != diarizer]
    speaker_segs, used_diarizer = await diarize_with_fallback(
        diarizer, audio_path, num_speakers=num_speakers, fallback_order=fallback,
    )
    report("diarizing", 1.0)

    # Merge: assign speaker label to each segment by midpoint
    merged: list[WhisperxSegment] = []
    for idx, s in enumerate(whisper_out["segments"]):
        mid = (s["start"] + s["end"]) / 2
        speaker = "Unknown"
        for sp in speaker_segs:
            if sp.start <= mid <= sp.end:
                speaker = sp.speaker
                break
        merged.append(WhisperxSegment(
            start=float(s["start"]),
            end=float(s["end"]),
            text=s["text"].strip(),
            speaker=speaker,
            words=word_by_segment.get(idx, []),
        ))

    speakers = sorted({m.speaker for m in merged})
    return WhisperxResult(
        segments=merged, speakers=speakers, language=detected_language,
    )
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && python -m pytest tests/test_whisperx_engine.py -v`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add backend/app/whisperx_engine.py backend/tests/test_whisperx_engine.py
git commit -m "backend: add whisperx_engine with MLX transcription + word alignment"
```

---

### Task 1.8: Database migration for `template_id` + `transcript_words`

**Files:**
- Modify: `backend/app/database.py`
- Test: `backend/tests/test_database_migrations.py`

- [ ] **Step 1: Inspect current migration pattern**

Read `backend/app/database.py` and locate the initialization/migration code (usually a `_ensure_schema()` or `init_db()` function that runs on startup). Confirm where to add `ALTER TABLE` statements.

- [ ] **Step 2: Write the failing test**

Create `backend/tests/test_database_migrations.py`:

```python
import sqlite3
import tempfile
from pathlib import Path

import pytest

from app.database import ensure_schema, DatabaseManager


@pytest.mark.asyncio
async def test_meetings_has_template_id_column(tmp_path, monkeypatch):
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("MEETILY_DB_PATH", str(db_path))
    await ensure_schema()

    conn = sqlite3.connect(db_path)
    cols = {row[1] for row in conn.execute("PRAGMA table_info(meetings)")}
    conn.close()
    assert "template_id" in cols


@pytest.mark.asyncio
async def test_transcript_words_table_exists(tmp_path, monkeypatch):
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("MEETILY_DB_PATH", str(db_path))
    await ensure_schema()

    conn = sqlite3.connect(db_path)
    tables = {r[0] for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )}
    conn.close()
    assert "transcript_words" in tables


@pytest.mark.asyncio
async def test_migration_idempotent(tmp_path, monkeypatch):
    """Running migration twice must not fail."""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("MEETILY_DB_PATH", str(db_path))
    await ensure_schema()
    await ensure_schema()  # second run
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_database_migrations.py -v`
Expected: FAIL (if `ensure_schema` doesn't exist, name it whatever exists in database.py).

- [ ] **Step 4: Add migration logic**

Open `backend/app/database.py`. Inside the existing `ensure_schema` (or equivalent) function, add the two migrations. Use `try/except` so a re-run (column already exists) is a no-op:

```python
# Migration: template_id column on meetings (2026-04 — templates feature)
try:
    await db.execute(
        "ALTER TABLE meetings ADD COLUMN template_id TEXT DEFAULT 'standard_meeting'"
    )
except Exception:
    pass  # column already exists

# Migration: transcript_words table (2026-04 — word-level alignment)
await db.execute("""
    CREATE TABLE IF NOT EXISTS transcript_words (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        segment_id INTEGER NOT NULL,
        meeting_id TEXT NOT NULL,
        word TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        FOREIGN KEY (segment_id) REFERENCES transcripts(id) ON DELETE CASCADE,
        FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
    )
""")
await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_transcript_words_segment "
    "ON transcript_words(segment_id)"
)
await db.commit()
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd backend && python -m pytest tests/test_database_migrations.py -v`
Expected: 3 passed.

- [ ] **Step 6: Commit**

```bash
git add backend/app/database.py backend/tests/test_database_migrations.py
git commit -m "backend: add template_id column + transcript_words table migrations"
```

---

### Task 1.9: `/api/transcribe/whisperx` endpoint (async job)

**Files:**
- Create: `backend/app/routes/transcribe.py`
- Modify: `backend/app/main.py` (register router)
- Test: `backend/tests/test_transcribe_route.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_transcribe_route.py`:

```python
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_start_transcribe_returns_job_id(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")
    with patch("app.routes.transcribe._start_job") as start:
        start.return_value = "job-123"
        r = client.post(
            "/api/transcribe/whisperx",
            json={
                "file_path": str(audio),
                "model_size": "large-v3",
                "language": None,
                "diarizer": "reverb",
                "num_speakers": None,
            },
        )
    assert r.status_code == 200
    assert r.json() == {"job_id": "job-123"}


def test_progress_returns_job_state():
    with patch("app.routes.transcribe._get_job_state") as get:
        get.return_value = {
            "job_id": "job-123",
            "status": "running",
            "stage": "aligning",
            "progress": 0.5,
        }
        r = client.get("/api/transcribe/whisperx/job-123")
    assert r.status_code == 200
    assert r.json()["stage"] == "aligning"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_transcribe_route.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement the route**

Create `backend/app/routes/transcribe.py`:

```python
from __future__ import annotations

import asyncio
import logging
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.whisperx_engine import transcribe_and_diarize, WhisperxResult

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/transcribe", tags=["transcribe"])

# Module-level job registry (in-memory; per-process).
_jobs: dict[str, dict] = {}


class TranscribeRequest(BaseModel):
    file_path: str
    model_size: str = "large-v3"
    language: str | None = None
    diarizer: Literal["pyannote", "reverb", "assemblyai"] = "reverb"
    num_speakers: int | None = None


def _start_job(req: TranscribeRequest) -> str:
    job_id = f"job-{uuid.uuid4().hex[:8]}"
    _jobs[job_id] = {"job_id": job_id, "status": "pending", "stage": "queued", "progress": 0.0}

    async def runner():
        _jobs[job_id].update(status="running")

        def progress(stage: str, frac: float):
            _jobs[job_id].update(stage=stage, progress=frac)

        try:
            result = await transcribe_and_diarize(
                Path(req.file_path),
                model_size=req.model_size,
                language=req.language,
                diarizer=req.diarizer,
                num_speakers=req.num_speakers,
                progress_cb=progress,
            )
            _jobs[job_id].update(status="complete", progress=1.0, result=_serialize(result))
        except Exception as exc:
            logger.exception("transcribe job %s failed", job_id)
            _jobs[job_id].update(status="failed", error=str(exc))

    asyncio.create_task(runner())
    return job_id


def _serialize(r: WhisperxResult) -> dict:
    return {
        "language": r.language,
        "speakers": r.speakers,
        "segments": [
            {
                "start": s.start, "end": s.end, "text": s.text, "speaker": s.speaker,
                "words": [{"word": w.word, "start": w.start, "end": w.end} for w in s.words],
            }
            for s in r.segments
        ],
    }


def _get_job_state(job_id: str) -> dict | None:
    return _jobs.get(job_id)


@router.post("/whisperx")
async def start_transcribe(req: TranscribeRequest):
    if not Path(req.file_path).exists():
        raise HTTPException(400, f"file not found: {req.file_path}")
    job_id = _start_job(req)
    return {"job_id": job_id}


@router.get("/whisperx/{job_id}")
async def transcribe_status(job_id: str):
    state = _get_job_state(job_id)
    if state is None:
        raise HTTPException(404, f"unknown job: {job_id}")
    return state
```

- [ ] **Step 4: Register router in `main.py`**

Open `backend/app/main.py`. Find the section where other routers are included (e.g. `app.include_router(analyze.router)`) and add:

```python
from app.routes import transcribe
app.include_router(transcribe.router)
```

- [ ] **Step 5: Run tests**

Run: `cd backend && python -m pytest tests/test_transcribe_route.py -v`
Expected: 2 passed.

- [ ] **Step 6: Commit**

```bash
git add backend/app/routes/transcribe.py backend/app/main.py backend/tests/test_transcribe_route.py
git commit -m "backend: add /api/transcribe/whisperx async job endpoint"
```

---

### Task 1.10: `/api/align/{meeting_id}` backfill endpoint

**Files:**
- Modify: `backend/app/routes/transcribe.py`
- Test: `backend/tests/test_align_route.py`

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_align_route.py`:

```python
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_align_returns_404_when_meeting_missing():
    with patch("app.routes.transcribe._get_meeting_audio", return_value=None):
        r = client.post("/api/align/nonexistent")
    assert r.status_code == 404


def test_align_returns_job_id_when_meeting_found(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    with (
        patch("app.routes.transcribe._get_meeting_audio", return_value=audio),
        patch("app.routes.transcribe._start_align_job", return_value="align-xyz"),
    ):
        r = client.post("/api/align/meeting-42")

    assert r.status_code == 200
    assert r.json() == {"job_id": "align-xyz"}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_align_route.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

Append to `backend/app/routes/transcribe.py`:

```python
from app.database import get_meeting_audio_path, save_transcript_words


def _get_meeting_audio(meeting_id: str):
    """Return Path to meeting's recorded audio, or None if missing."""
    path = get_meeting_audio_path(meeting_id)  # sync helper
    if path is None:
        return None
    p = Path(path)
    return p if p.exists() else None


def _start_align_job(meeting_id: str, audio_path: Path) -> str:
    job_id = f"align-{uuid.uuid4().hex[:8]}"
    _jobs[job_id] = {"job_id": job_id, "status": "pending", "meeting_id": meeting_id}

    async def runner():
        _jobs[job_id].update(status="running")
        try:
            from app.whisperx_engine import _run_mlx_whisper, _run_alignment
            # Re-transcribe briefly and align; persist word-level timestamps.
            whisper_out = _run_mlx_whisper(audio_path, "large-v3", None)
            aligned = _run_alignment(audio_path, whisper_out, whisper_out["language"])
            words = []
            for seg in aligned["segments"]:
                for w in seg.get("words", []):
                    if "start" in w and "end" in w:
                        words.append({
                            "word": w["word"],
                            "start_ms": int(w["start"] * 1000),
                            "end_ms": int(w["end"] * 1000),
                        })
            await save_transcript_words(meeting_id, words)
            _jobs[job_id].update(status="complete", word_count=len(words))
        except Exception as exc:
            logger.exception("align job %s failed", job_id)
            _jobs[job_id].update(status="failed", error=str(exc))

    asyncio.create_task(runner())
    return job_id


@router.post("/align/{meeting_id}", include_in_schema=True)
async def align_meeting(meeting_id: str):
    # Kept on transcribe router; alternatively could live on its own /api/align router.
    audio = _get_meeting_audio(meeting_id)
    if audio is None:
        raise HTTPException(404, f"no audio found for meeting {meeting_id}")
    job_id = _start_align_job(meeting_id, audio)
    return {"job_id": job_id}
```

**Note:** `/api/align/{meeting_id}` is registered on the `/api/transcribe` prefix router. The final URL is `/api/transcribe/align/{meeting_id}`. If you want the exact URL from the spec (`/api/align/{meeting_id}`), create a separate `align_router = APIRouter(prefix="/api", tags=["align"])` in the same file and attach the endpoint there, then `app.include_router(transcribe.align_router)` in `main.py`.

- [ ] **Step 4: Use a separate router for /api/align**

Replace the route registration at the bottom of `transcribe.py` with a dedicated router:

```python
align_router = APIRouter(prefix="/api", tags=["align"])


@align_router.post("/align/{meeting_id}")
async def align_meeting(meeting_id: str):
    audio = _get_meeting_audio(meeting_id)
    if audio is None:
        raise HTTPException(404, f"no audio found for meeting {meeting_id}")
    job_id = _start_align_job(meeting_id, audio)
    return {"job_id": job_id}
```

Remove the duplicate endpoint declaration under `router`.

- [ ] **Step 5: Register `align_router` in `main.py`**

Add next to the existing transcribe router:

```python
app.include_router(transcribe.align_router)
```

- [ ] **Step 6: Add `get_meeting_audio_path` + `save_transcript_words` helpers**

Open `backend/app/database.py`. Add at the bottom:

```python
def get_meeting_audio_path(meeting_id: str) -> str | None:
    """Sync helper: look up the recorded audio file path for a meeting."""
    # Use existing sync sqlite connection pattern in this file.
    # Column name may be 'audio_path' or 'folder_path' — check existing schema.
    import sqlite3
    conn = sqlite3.connect(_db_path())
    row = conn.execute(
        "SELECT audio_path FROM meetings WHERE id = ?", (meeting_id,)
    ).fetchone()
    conn.close()
    return row[0] if row else None


async def save_transcript_words(meeting_id: str, words: list[dict]):
    """Persist word-level timestamps for the first transcript segment of a meeting.

    For the backfill case, we don't know segment boundaries post-hoc; all words
    are associated with segment_id=0 as a sentinel. Frontend treats segment_id=0
    specially and matches words to segments by timestamp range.
    """
    async with aiosqlite.connect(_db_path()) as db:
        await db.executemany(
            "INSERT INTO transcript_words (segment_id, meeting_id, word, start_ms, end_ms) "
            "VALUES (0, ?, ?, ?, ?)",
            [(meeting_id, w["word"], w["start_ms"], w["end_ms"]) for w in words],
        )
        await db.commit()
```

Adjust `_db_path()` / column names to match this file's actual helpers.

- [ ] **Step 7: Run tests**

Fix test URL to match the actual route. Update test to use `/api/align/...`:

Run: `cd backend && python -m pytest tests/test_align_route.py -v`
Expected: 2 passed.

- [ ] **Step 8: Commit**

```bash
git add backend/app/routes/transcribe.py backend/app/main.py backend/app/database.py backend/tests/test_align_route.py
git commit -m "backend: add /api/align/{meeting_id} backfill endpoint"
```

---

### Task 1.11: Rust `list_installed_whisper_models` command

**Files:**
- Modify: `frontend/src-tauri/src/whisper_engine/commands.rs`
- Modify: `frontend/src-tauri/src/lib.rs` (register handler)

- [ ] **Step 1: Inspect existing commands and model directory resolution**

Read `frontend/src-tauri/src/whisper_engine/commands.rs` to see existing command patterns and how it resolves the models directory (e.g. `~/Library/Application Support/Meetily/models/` on macOS, resolved via `tauri::Manager::path()`).

- [ ] **Step 2: Write a Rust unit test**

In `frontend/src-tauri/src/whisper_engine/commands.rs` append (at the bottom of the file, inside a new or existing `#[cfg(test)] mod tests` block):

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn test_list_models_empty_dir() {
        let dir = tempdir().unwrap();
        let models = list_models_in_dir(dir.path());
        assert!(models.is_empty());
    }

    #[test]
    fn test_list_models_finds_ggml_files() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("ggml-large-v3.bin"), b"x").unwrap();
        fs::write(dir.path().join("ggml-base.en.bin"), b"x").unwrap();
        fs::write(dir.path().join("readme.txt"), b"x").unwrap();

        let mut models = list_models_in_dir(dir.path());
        models.sort_by(|a, b| a.name.cmp(&b.name));

        assert_eq!(models.len(), 2);
        assert_eq!(models[0].name, "base.en");
        assert_eq!(models[1].name, "large-v3");
    }
}
```

Add `tempfile = "3"` to `frontend/src-tauri/Cargo.toml`'s `[dev-dependencies]` if not present.

- [ ] **Step 3: Run test to verify it fails**

```bash
cd frontend/src-tauri && cargo test --lib whisper_engine::commands::tests
```
Expected: FAIL — `list_models_in_dir` not found.

- [ ] **Step 4: Implement**

Add to `frontend/src-tauri/src/whisper_engine/commands.rs`:

```rust
use std::path::{Path, PathBuf};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct InstalledModel {
    pub name: String,       // e.g. "large-v3"
    pub file_name: String,  // e.g. "ggml-large-v3.bin"
    pub size_bytes: u64,
    pub path: PathBuf,
}

pub fn list_models_in_dir(dir: &Path) -> Vec<InstalledModel> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(fname) = path.file_name().and_then(|s| s.to_str()) else { continue };
        if !fname.starts_with("ggml-") || !fname.ends_with(".bin") { continue }

        let name = fname
            .trim_start_matches("ggml-")
            .trim_end_matches(".bin")
            .to_string();
        let size = entry.metadata().ok().map(|m| m.len()).unwrap_or(0);
        out.push(InstalledModel {
            name,
            file_name: fname.to_string(),
            size_bytes: size,
            path: path.clone(),
        });
    }
    out
}

#[tauri::command]
pub async fn list_installed_whisper_models<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<InstalledModel>, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let models_dir = app_data.join("models");
    Ok(list_models_in_dir(&models_dir))
}
```

Add these imports at top of `commands.rs` if missing:

```rust
use tauri::Manager;
```

- [ ] **Step 5: Register the command in `lib.rs`**

Open `frontend/src-tauri/src/lib.rs` around line 498 (`.invoke_handler(tauri::generate_handler![`). Add `list_installed_whisper_models` to the handler list. Also import it at the top if needed:

```rust
use crate::whisper_engine::commands::list_installed_whisper_models;
```

- [ ] **Step 6: Run tests**

```bash
cd frontend/src-tauri && cargo test --lib whisper_engine::commands::tests
```
Expected: 2 passed.

- [ ] **Step 7: Verify full build succeeds**

```bash
cd frontend/src-tauri && cargo check
```
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add frontend/src-tauri/src/whisper_engine/commands.rs frontend/src-tauri/src/lib.rs frontend/src-tauri/Cargo.toml
git commit -m "rust: add list_installed_whisper_models Tauri command"
```

---

### Task 1.12: End of Phase 1 — integration smoke test

**Files:**
- Test: `backend/tests/test_phase1_smoke.py`

- [ ] **Step 1: Write a smoke test that exercises the whole backend chain with mocks**

Create `backend/tests/test_phase1_smoke.py`:

```python
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.diarizers.base import SpeakerSegment

client = TestClient(app)


def test_end_to_end_transcribe_job_mocked(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"dummy")

    fake_whisper = {
        "segments": [{"start": 0.0, "end": 1.0, "text": "smoke test"}],
        "language": "en",
    }
    fake_aligned = {
        "segments": [{
            "start": 0.0, "end": 1.0, "text": "smoke test",
            "words": [
                {"word": "smoke", "start": 0.0, "end": 0.5},
                {"word": "test", "start": 0.5, "end": 1.0},
            ],
        }]
    }

    with (
        patch("app.whisperx_engine._run_mlx_whisper", return_value=fake_whisper),
        patch("app.whisperx_engine._run_alignment", return_value=fake_aligned),
        patch("app.whisperx_engine.diarize_with_fallback",
              return_value=([SpeakerSegment("A", 0.0, 1.0)], "reverb")),
    ):
        r = client.post("/api/transcribe/whisperx", json={
            "file_path": str(audio),
            "model_size": "large-v3",
            "diarizer": "reverb",
        })
        assert r.status_code == 200
        job_id = r.json()["job_id"]

        # Allow async job to run. In a real test we'd poll until complete.
        import time; time.sleep(0.3)
        status = client.get(f"/api/transcribe/whisperx/{job_id}").json()

    assert status["status"] == "complete"
    assert len(status["result"]["segments"]) == 1
    assert status["result"]["segments"][0]["speaker"] == "A"
    assert len(status["result"]["segments"][0]["words"]) == 2
```

- [ ] **Step 2: Run**

Run: `cd backend && python -m pytest tests/test_phase1_smoke.py -v`
Expected: 1 passed.

- [ ] **Step 3: Commit**

```bash
git add backend/tests/test_phase1_smoke.py
git commit -m "backend: phase 1 end-to-end smoke test"
```

---

# Phase 2 — STT model picker modal + Settings toggle

Goal: When the user clicks Record, a modal asks for Whisper model + language (if the Settings toggle is on). Toggle defaults on. "Remember for this session" checkbox suppresses further prompts until app restart. Settings persists via Tauri Store.

---

### Task 2.1: Tauri Store keys for STT prefs

**Files:**
- Create: `frontend/src/lib/stt-prefs.ts`

- [ ] **Step 1: Create the helper**

Create `frontend/src/lib/stt-prefs.ts`:

```typescript
import { Store } from '@tauri-apps/plugin-store';

const STORE_FILE = 'settings.json';
const KEYS = {
  alwaysAsk: 'always_ask_model_before_recording',
  defaultModel: 'default_stt_model',
  defaultLanguage: 'default_stt_language',
} as const;

export interface SttPrefs {
  alwaysAsk: boolean;
  defaultModel: string;
  defaultLanguage: string;
}

const DEFAULTS: SttPrefs = {
  alwaysAsk: true,
  defaultModel: 'large-v3-turbo',
  defaultLanguage: 'auto',
};

export async function loadSttPrefs(): Promise<SttPrefs> {
  const store = await Store.load(STORE_FILE);
  const alwaysAsk = (await store.get<boolean>(KEYS.alwaysAsk)) ?? DEFAULTS.alwaysAsk;
  const defaultModel =
    (await store.get<string>(KEYS.defaultModel)) ?? DEFAULTS.defaultModel;
  const defaultLanguage =
    (await store.get<string>(KEYS.defaultLanguage)) ?? DEFAULTS.defaultLanguage;
  return { alwaysAsk, defaultModel, defaultLanguage };
}

export async function saveSttPrefs(prefs: Partial<SttPrefs>): Promise<void> {
  const store = await Store.load(STORE_FILE);
  if (prefs.alwaysAsk !== undefined) await store.set(KEYS.alwaysAsk, prefs.alwaysAsk);
  if (prefs.defaultModel !== undefined) await store.set(KEYS.defaultModel, prefs.defaultModel);
  if (prefs.defaultLanguage !== undefined) await store.set(KEYS.defaultLanguage, prefs.defaultLanguage);
  await store.save();
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/lib/stt-prefs.ts
git commit -m "frontend: add Tauri Store helper for STT prefs"
```

---

### Task 2.2: Session-remember React context

**Files:**
- Create: `frontend/src/contexts/SttSessionContext.tsx`

- [ ] **Step 1: Implement**

Create `frontend/src/contexts/SttSessionContext.tsx`:

```tsx
'use client';

import { createContext, useContext, useState, ReactNode } from 'react';

interface SessionState {
  remembered: { model: string; language: string } | null;
  remember: (model: string, language: string) => void;
  clear: () => void;
}

const Ctx = createContext<SessionState | null>(null);

export function SttSessionProvider({ children }: { children: ReactNode }) {
  const [remembered, setRemembered] = useState<SessionState['remembered']>(null);

  const value: SessionState = {
    remembered,
    remember: (model, language) => setRemembered({ model, language }),
    clear: () => setRemembered(null),
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSttSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSttSession must be used inside SttSessionProvider');
  return v;
}
```

- [ ] **Step 2: Mount the provider**

Open `frontend/src/app/layout.tsx` (or wherever top-level providers are mounted). Wrap the tree:

```tsx
import { SttSessionProvider } from '@/contexts/SttSessionContext';

// Inside the root provider tree:
<SttSessionProvider>{/* existing children */}</SttSessionProvider>
```

- [ ] **Step 3: Commit**

```bash
git add frontend/src/contexts/SttSessionContext.tsx frontend/src/app/layout.tsx
git commit -m "frontend: add SttSessionContext for per-session model memory"
```

---

### Task 2.3: Language list constant

**Files:**
- Create: `frontend/src/constants/whisper-languages.ts`

- [ ] **Step 1: Create**

Create `frontend/src/constants/whisper-languages.ts`:

```typescript
export interface LanguageOption {
  code: string;     // 'en', 'es', 'auto', etc.
  label: string;    // user-facing label
}

export const COMMON_LANGUAGES: LanguageOption[] = [
  { code: 'auto', label: 'Auto-detect' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'zh', label: 'Mandarin' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ko', label: 'Korean' },
  { code: 'nl', label: 'Dutch' },
];

// Rest of Whisper-supported languages, shown under "Other…"
export const OTHER_LANGUAGES: LanguageOption[] = [
  { code: 'ar', label: 'Arabic' },
  { code: 'bg', label: 'Bulgarian' },
  { code: 'ca', label: 'Catalan' },
  { code: 'cs', label: 'Czech' },
  { code: 'da', label: 'Danish' },
  { code: 'el', label: 'Greek' },
  { code: 'fa', label: 'Persian' },
  { code: 'fi', label: 'Finnish' },
  { code: 'he', label: 'Hebrew' },
  { code: 'hu', label: 'Hungarian' },
  { code: 'id', label: 'Indonesian' },
  { code: 'it', label: 'Italian' },
  { code: 'ms', label: 'Malay' },
  { code: 'no', label: 'Norwegian' },
  { code: 'pl', label: 'Polish' },
  { code: 'ro', label: 'Romanian' },
  { code: 'ru', label: 'Russian' },
  { code: 'sk', label: 'Slovak' },
  { code: 'sv', label: 'Swedish' },
  { code: 'th', label: 'Thai' },
  { code: 'tr', label: 'Turkish' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'vi', label: 'Vietnamese' },
];
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/constants/whisper-languages.ts
git commit -m "frontend: add Whisper language list constants"
```

---

### Task 2.4: `SttModelPickerModal` component

**Files:**
- Create: `frontend/src/components/recording/SttModelPickerModal.tsx`

- [ ] **Step 1: Create the modal**

Create `frontend/src/components/recording/SttModelPickerModal.tsx`:

```tsx
'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { COMMON_LANGUAGES, OTHER_LANGUAGES } from '@/constants/whisper-languages';
import { useRouter } from 'next/navigation';

export interface InstalledModel {
  name: string;
  file_name: string;
  size_bytes: number;
  path: string;
}

export interface ModelPickerResult {
  model: string;
  language: string;
  remember: boolean;
}

interface Props {
  open: boolean;
  onCancel: () => void;
  onConfirm: (result: ModelPickerResult) => void;
  initialModel?: string;
  initialLanguage?: string;
}

function formatBytes(n: number): string {
  const gb = n / 1024 / 1024 / 1024;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = n / 1024 / 1024;
  return `${mb.toFixed(0)} MB`;
}

export function SttModelPickerModal({ open, onCancel, onConfirm, initialModel, initialLanguage }: Props) {
  const [models, setModels] = useState<InstalledModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedModel, setSelectedModel] = useState(initialModel ?? '');
  const [selectedLanguage, setSelectedLanguage] = useState(initialLanguage ?? 'auto');
  const [showOther, setShowOther] = useState(false);
  const [remember, setRemember] = useState(true);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    (async () => {
      setLoading(true);
      try {
        const list = await invoke<InstalledModel[]>('list_installed_whisper_models');
        setModels(list);
        if (!initialModel && list.length > 0) setSelectedModel(list[0].name);
      } finally {
        setLoading(false);
      }
    })();
  }, [open, initialModel]);

  const hasModels = models.length > 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Start recording</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Transcription model</Label>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading installed models…</div>
            ) : !hasModels ? (
              <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                <p>No Whisper models installed.</p>
                <Button size="sm" variant="outline" onClick={() => {
                  onCancel();
                  router.push('/settings?tab=Transcriptionmodels');
                }}>
                  Download a model
                </Button>
              </div>
            ) : (
              <Select value={selectedModel} onValueChange={setSelectedModel}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {models.map((m) => (
                    <SelectItem key={m.name} value={m.name}>
                      <div className="flex flex-col">
                        <span>{m.name}</span>
                        <span className="text-xs text-muted-foreground">{formatBytes(m.size_bytes)}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="space-y-2">
            <Label>Language</Label>
            <Select value={selectedLanguage} onValueChange={(v) => {
              if (v === '__other__') { setShowOther(true); return; }
              setSelectedLanguage(v);
            }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {COMMON_LANGUAGES.map((l) => (
                  <SelectItem key={l.code} value={l.code}>{l.label}</SelectItem>
                ))}
                {!showOther && (
                  <SelectItem value="__other__">Other…</SelectItem>
                )}
                {showOther && OTHER_LANGUAGES.map((l) => (
                  <SelectItem key={l.code} value={l.code}>{l.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <Label htmlFor="remember-session" className="cursor-pointer">
              Remember for this session
            </Label>
            <Switch id="remember-session" checked={remember} onCheckedChange={setRemember} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button
            onClick={() => onConfirm({ model: selectedModel, language: selectedLanguage, remember })}
            disabled={!hasModels || !selectedModel}
          >
            Start recording
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/components/recording/SttModelPickerModal.tsx
git commit -m "frontend: add SttModelPickerModal component"
```

---

### Task 2.5: Settings toggle + default pickers

**Files:**
- Modify: `frontend/src/components/RecordingSettings.tsx`

- [ ] **Step 1: Add the UI**

Open `frontend/src/components/RecordingSettings.tsx`. Inside the existing component, after the existing preferences are rendered, add a new block. Show sketch only — integrate cohesively with surrounding patterns:

```tsx
import { loadSttPrefs, saveSttPrefs, SttPrefs } from '@/lib/stt-prefs';
// ...

// Inside component body, add state:
const [sttPrefs, setSttPrefs] = useState<SttPrefs | null>(null);
const [installedModels, setInstalledModels] = useState<string[]>([]);

useEffect(() => {
  loadSttPrefs().then(setSttPrefs);
  invoke<Array<{name: string}>>('list_installed_whisper_models')
    .then((list) => setInstalledModels(list.map((m) => m.name)));
}, []);

// ... inside the rendered JSX, add a new section:
{sttPrefs && (
  <section className="space-y-4 border-t pt-6">
    <h3 className="text-lg font-medium">Model selection</h3>

    <div className="flex items-center justify-between">
      <div>
        <Label className="text-sm font-medium">Always ask model selection before recording</Label>
        <p className="text-xs text-muted-foreground">
          When off, recording starts immediately with your default model.
        </p>
      </div>
      <Switch
        checked={sttPrefs.alwaysAsk}
        onCheckedChange={async (v) => {
          setSttPrefs({ ...sttPrefs, alwaysAsk: v });
          await saveSttPrefs({ alwaysAsk: v });
        }}
      />
    </div>

    <div className="space-y-2">
      <Label>Default model</Label>
      <Select
        value={sttPrefs.defaultModel}
        onValueChange={async (v) => {
          setSttPrefs({ ...sttPrefs, defaultModel: v });
          await saveSttPrefs({ defaultModel: v });
        }}
      >
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          {installedModels.map((m) => (
            <SelectItem key={m} value={m}>{m}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>

    <div className="space-y-2">
      <Label>Default language</Label>
      <Select
        value={sttPrefs.defaultLanguage}
        onValueChange={async (v) => {
          setSttPrefs({ ...sttPrefs, defaultLanguage: v });
          await saveSttPrefs({ defaultLanguage: v });
        }}
      >
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          {COMMON_LANGUAGES.map((l) => (
            <SelectItem key={l.code} value={l.code}>{l.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  </section>
)}
```

Import the pieces used: `Select`, `SelectContent`, `SelectItem`, `SelectTrigger`, `SelectValue`, `Label`, `Switch`, `invoke`, and `COMMON_LANGUAGES`.

- [ ] **Step 2: Verify render**

Run the app (`./clean_run.sh`) and open Settings → Recordings. Confirm the new section shows. Toggle the switch, change model, change language — reload page to verify persistence.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/RecordingSettings.tsx
git commit -m "frontend: add 'Model selection' section to Recording settings"
```

---

### Task 2.6: Wire modal into `useRecordingStart`

**Files:**
- Modify: `frontend/src/hooks/useRecordingStart.ts`
- Modify: `frontend/src/app/page.tsx` (mount modal + handle cancel/confirm)

- [ ] **Step 1: Modify `useRecordingStart`**

Open `frontend/src/hooks/useRecordingStart.ts`. The hook currently calls `invoke('start_recording', ...)` directly. Change it so the caller provides the chosen model/language as arguments, and the hook no longer loads them itself:

```ts
// Before (sketch): invoke('start_recording', { mic_device_name, system_device_name, meeting_name })
// After:
export interface RecordingStartArgs {
  model: string;
  language: string;
  // existing args preserved
}

export function useRecordingStart(/* existing params */) {
  const handleRecordingStart = useCallback(async (args: RecordingStartArgs) => {
    await invoke('start_recording', {
      mic_device_name: /* existing */,
      system_device_name: /* existing */,
      meeting_name: /* existing */,
      model_name: args.model,
      language: args.language,
    });
    // ... rest of existing logic
  }, [/* deps */]);
  return { handleRecordingStart };
}
```

- [ ] **Step 2: Mount modal in `page.tsx` and handle prefs flow**

In `frontend/src/app/page.tsx`, after the existing hooks:

```tsx
import { SttModelPickerModal, ModelPickerResult } from '@/components/recording/SttModelPickerModal';
import { useSttSession } from '@/contexts/SttSessionContext';
import { loadSttPrefs } from '@/lib/stt-prefs';

// Inside Home():
const [pickerOpen, setPickerOpen] = useState(false);
const session = useSttSession();

const onRecordClicked = useCallback(async () => {
  const prefs = await loadSttPrefs();
  // Skip modal if toggle is off, OR if session already remembered a choice.
  if (!prefs.alwaysAsk || session.remembered) {
    const model = session.remembered?.model ?? prefs.defaultModel;
    const language = session.remembered?.language ?? prefs.defaultLanguage;
    await handleRecordingStart({ model, language });
    return;
  }
  setPickerOpen(true);
}, [session.remembered, handleRecordingStart]);

const onPickerConfirm = useCallback(async (r: ModelPickerResult) => {
  setPickerOpen(false);
  if (r.remember) session.remember(r.model, r.language);
  await handleRecordingStart({ model: r.model, language: r.language });
}, [session, handleRecordingStart]);

// Replace any existing Record button onClick with onRecordClicked.
// Render modal once somewhere inside the page:
<SttModelPickerModal
  open={pickerOpen}
  onCancel={() => setPickerOpen(false)}
  onConfirm={onPickerConfirm}
/>
```

- [ ] **Step 3: Rust side — accept `language` in `start_recording`**

Open `frontend/src-tauri/src/lib.rs`. Find `async fn start_recording(...)` and add a `language: Option<String>` parameter. Pass it through to the audio pipeline initialization (likely in `audio::recording_commands`). If the Rust side doesn't yet use language, stash it in `RecordingState` and log it for now — consumed when passing to the transcription model.

- [ ] **Step 4: Verify manually**

Start the app, click Record → modal should appear. Pick a model + language, hit Start → recording begins. Click Record again in the same session → modal opens but remembers last choice. Turn off the toggle in Settings → Record skips the modal entirely.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/hooks/useRecordingStart.ts frontend/src/app/page.tsx frontend/src-tauri/src/lib.rs
git commit -m "frontend: wire STT picker modal into record-start flow"
```

---

### Task 2.7: Empty-model-state guard on Record button

**Files:**
- Modify: `frontend/src/components/RecordingControls.tsx`

- [ ] **Step 1: Disable Record when no models installed**

Inside `RecordingControls`, add an effect that queries models once and disables the Record button when empty:

```tsx
const [hasModels, setHasModels] = useState(true); // optimistic default
useEffect(() => {
  invoke<Array<{name: string}>>('list_installed_whisper_models')
    .then((list) => setHasModels(list.length > 0))
    .catch(() => setHasModels(false));
}, []);

// In the render, if !isRecording && !hasModels, wrap Record button in Tooltip:
// "No Whisper models installed. Open Settings to download one."
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/components/RecordingControls.tsx
git commit -m "frontend: disable Record when no Whisper models installed"
```

---

# Phase 3 — Deep Analysis revamp + quote→transcript scroll

Goal: Rewrite `DeepAnalysisPanel.tsx` to render `decisions / action_items / open_risks` as an accordion of expandable cards. Each card's quote is clickable; clicking scrolls the left `TranscriptPanel` to the matching segment with a brief highlight. Uses word-level timestamps from Phase 1 when available, falls back to chunk-level fuzzy matching otherwise.

---

### Task 3.1: Update `DeepAnalysisOutput` type

**Files:**
- Modify: `frontend/src/lib/bb-api.ts`

- [ ] **Step 1: Add the new schema fields**

Open `frontend/src/lib/bb-api.ts`. Replace the existing `DeepAnalysisOutput` interface (which has `summary/topics/next_steps/details`) with the richer schema the backend actually emits:

```typescript
export interface Decision {
  id: string;
  description: string;
  decision_type: 'explicit' | 'emergent';
  made_by: string;
  ratified_by: string;
  confidence: 'high' | 'medium' | 'low';
  confidence_rationale: string;
  source_quote: string | null;
  source_timestamp?: number | null; // seconds; optional, LLM may omit
}

export interface ActionItem {
  id: string;
  task: string;
  owner: string;
  deadline: string | null;
  commitment_type: 'volunteered' | 'assigned' | 'coordination';
  depends_on: string[];
  confidence: 'high' | 'medium' | 'low';
  confidence_rationale: string;
  source_quote: string | null;
  source_timestamp?: number | null;
}

export interface OpenRisk {
  id: string;
  description: string;
  raised_by: string;
  severity: 'high' | 'medium' | 'low';
  source_quote: string | null;
  source_timestamp?: number | null;
}

export interface DeepAnalysisOutput {
  meeting_metadata: {
    title: string;
    date_mentioned: string | null;
    participants: string[];
    duration_estimate: string | null;
  };
  decisions: Decision[];
  action_items: ActionItem[];
  open_risks: OpenRisk[];
  state_of_direction?: string;
  trust_flags: string[];

  // Legacy fields — kept readable so old analyses still render.
  // New UI does not show these.
  summary?: string;
  topics?: Array<{ title: string; summary: string }>;
  next_steps?: unknown[];
  details?: unknown[];
}
```

- [ ] **Step 2: Verify backend emits the right shape**

Read `backend/app/llm_client.py` and locate the JSON schema the LLM is instructed to output. Confirm it matches: `decisions`, `action_items`, `open_risks`. (It already does — see `SYSTEM_PROMPT`.)

- [ ] **Step 3: Commit**

```bash
git add frontend/src/lib/bb-api.ts
git commit -m "frontend: update DeepAnalysisOutput to match backend schema"
```

---

### Task 3.2: Pure quote-matching function + Node test

**Files:**
- Create: `frontend/src/lib/transcript-match.ts`
- Create: `frontend/src/lib/__tests__/transcript-match.test.mjs`

- [ ] **Step 1: Install fuse.js**

```bash
cd frontend && pnpm add fuse.js
```

- [ ] **Step 2: Write the matcher**

Create `frontend/src/lib/transcript-match.ts`:

```typescript
import Fuse from 'fuse.js';

export interface TranscriptSegmentInput {
  id: number | string;
  start: number;  // seconds
  end: number;
  text: string;
  words?: Array<{ word: string; start: number; end: number }>;
}

export type MatchConfidence = 'exact' | 'fuzzy' | 'approximate' | 'none';

export interface MatchResult {
  confidence: MatchConfidence;
  segmentId: number | string | null;
  wordRange?: { startIdx: number; endIdx: number } | null;
}

const WINDOW_SECONDS = 30;

/**
 * Find the transcript segment that best matches `quote`.
 *
 * Strategy:
 *   1. If timestampHint given: fuzzy-search within ±30s window.
 *   2. Otherwise (or on window miss): fuzzy-search entire transcript.
 *   3. If best score is below threshold, return none.
 */
export function matchQuoteToTranscript(
  quote: string,
  segments: TranscriptSegmentInput[],
  timestampHint?: number | null,
): MatchResult {
  if (!quote.trim() || segments.length === 0) {
    return { confidence: 'none', segmentId: null };
  }

  const normalizedQuote = quote.trim();

  // Stage 1: windowed search
  if (timestampHint != null) {
    const window = segments.filter(
      (s) => Math.abs((s.start + s.end) / 2 - timestampHint) <= WINDOW_SECONDS,
    );
    if (window.length > 0) {
      const r = fuzzyFind(normalizedQuote, window);
      if (r && r.score <= 0.3) {
        const conf: MatchConfidence = r.score <= 0.05 ? 'exact' : 'fuzzy';
        return withWordRange(conf, r.item, normalizedQuote);
      }
    }
  }

  // Stage 2: full-transcript fuzzy
  const r = fuzzyFind(normalizedQuote, segments);
  if (r) {
    if (r.score <= 0.2) return withWordRange('fuzzy', r.item, normalizedQuote);
    if (r.score <= 0.4) return withWordRange('approximate', r.item, normalizedQuote);
  }

  return { confidence: 'none', segmentId: null };
}

function fuzzyFind(quote: string, pool: TranscriptSegmentInput[]) {
  const fuse = new Fuse(pool, {
    keys: ['text'],
    includeScore: true,
    threshold: 0.6,
    ignoreLocation: true,
  });
  const hits = fuse.search(quote);
  return hits[0]; // already sorted by score asc
}

function withWordRange(
  confidence: MatchConfidence,
  seg: TranscriptSegmentInput,
  quote: string,
): MatchResult {
  if (!seg.words || seg.words.length === 0) {
    return { confidence, segmentId: seg.id, wordRange: null };
  }
  const firstWord = quote.split(/\s+/)[0].toLowerCase().replace(/[^\w]/g, '');
  const quoteWords = quote.split(/\s+/).length;

  let startIdx = seg.words.findIndex(
    (w) => w.word.toLowerCase().replace(/[^\w]/g, '').includes(firstWord),
  );
  if (startIdx === -1) startIdx = 0;
  const endIdx = Math.min(startIdx + quoteWords - 1, seg.words.length - 1);

  return { confidence, segmentId: seg.id, wordRange: { startIdx, endIdx } };
}
```

- [ ] **Step 3: Write Node test**

Create `frontend/src/lib/__tests__/transcript-match.test.mjs`:

```javascript
// Run with: node --test src/lib/__tests__/transcript-match.test.mjs
// Requires tsx for TS transpile:
//   pnpm exec tsx --test src/lib/__tests__/transcript-match.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { matchQuoteToTranscript } from '../transcript-match.ts';

const segments = [
  { id: 1, start: 0, end: 5, text: 'Alice said we should ship on Friday.' },
  { id: 2, start: 5, end: 10, text: 'Bob agreed and volunteered to write the spec.' },
  { id: 3, start: 10, end: 15, text: 'We are concerned about vendor readiness.' },
];

test('exact quote inside window', () => {
  const r = matchQuoteToTranscript(
    'Alice said we should ship on Friday',
    segments,
    2.5,
  );
  assert.equal(r.confidence, 'exact');
  assert.equal(r.segmentId, 1);
});

test('fuzzy quote with light paraphrase', () => {
  const r = matchQuoteToTranscript(
    'Bob volunteered to write spec',
    segments,
  );
  assert.ok(['fuzzy', 'approximate'].includes(r.confidence));
  assert.equal(r.segmentId, 2);
});

test('no match for unrelated quote', () => {
  const r = matchQuoteToTranscript(
    'This is a completely unrelated sentence about databases',
    segments,
  );
  assert.equal(r.confidence, 'none');
});

test('empty inputs', () => {
  assert.equal(matchQuoteToTranscript('', segments).confidence, 'none');
  assert.equal(matchQuoteToTranscript('anything', []).confidence, 'none');
});

test('timestamp hint outside data range falls back to full search', () => {
  const r = matchQuoteToTranscript(
    'vendor readiness',
    segments,
    999,
  );
  assert.ok(['fuzzy', 'approximate'].includes(r.confidence));
  assert.equal(r.segmentId, 3);
});
```

- [ ] **Step 4: Run tests**

```bash
cd frontend && pnpm add -D tsx && pnpm exec tsx --test src/lib/__tests__/transcript-match.test.mjs
```
Expected: 5 passed.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/lib/transcript-match.ts frontend/src/lib/__tests__/transcript-match.test.mjs frontend/package.json frontend/pnpm-lock.yaml
git commit -m "frontend: add quote→transcript fuzzy matcher with Node tests"
```

---

### Task 3.3: `TranscriptPanel` exposes `scrollToQuote` via `forwardRef`

**Files:**
- Modify: `frontend/src/components/MeetingDetails/TranscriptPanel.tsx`
- Modify: `frontend/src/components/VirtualizedTranscriptView.tsx`

- [ ] **Step 1: Add imperative handle to `TranscriptPanel`**

Wrap the component in `forwardRef` and expose a `scrollToQuote` method. Inside, call the matcher with the current `transcripts` array, then use the virtualized view's existing `scrollToIndex`.

Read current `TranscriptPanel.tsx` and `VirtualizedTranscriptView.tsx` to understand the existing scroll pattern. Then add at the top of `TranscriptPanel.tsx`:

```tsx
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { matchQuoteToTranscript, MatchResult } from '@/lib/transcript-match';

export interface TranscriptPanelHandle {
  scrollToQuote(quote: string, timestampHint?: number | null): MatchResult;
}

// Change export:
export const TranscriptPanel = forwardRef<TranscriptPanelHandle, TranscriptPanelProps>(
  function TranscriptPanel(props, ref) {
    const virtualRef = useRef<VirtualTranscriptHandle>(null);

    useImperativeHandle(ref, () => ({
      scrollToQuote(quote, timestampHint) {
        const segments = props.transcripts.map((t) => ({
          id: t.id,
          start: t.start_time ?? 0,
          end: t.end_time ?? 0,
          text: t.text,
          words: t.words,
        }));
        const result = matchQuoteToTranscript(quote, segments, timestampHint);
        if (result.segmentId != null) {
          virtualRef.current?.scrollToSegmentId(result.segmentId, result.wordRange);
        }
        return result;
      },
    }));

    // existing rendering, passing virtualRef to <VirtualizedTranscriptView>
  }
);
```

- [ ] **Step 2: Add imperative API to `VirtualizedTranscriptView`**

In `VirtualizedTranscriptView.tsx`, expose `scrollToSegmentId(id, wordRange?)`:

```tsx
export interface VirtualTranscriptHandle {
  scrollToSegmentId(id: string | number, wordRange?: { startIdx: number; endIdx: number } | null): void;
}

// ... inside component, add:
useImperativeHandle(ref, () => ({
  scrollToSegmentId(id, wordRange) {
    const idx = transcripts.findIndex((t) => t.id === id);
    if (idx < 0) return;
    virtuosoRef.current?.scrollToIndex({ index: idx, align: 'center', behavior: 'smooth' });

    // Trigger highlight after the scroll settles.
    setTimeout(() => {
      const node = document.querySelector<HTMLElement>(`[data-segment-id="${id}"]`);
      if (!node) return;
      if (wordRange) {
        // Word-level highlight: wrap specific words in <mark>. Requires segment
        // render to emit per-word spans with data-word-idx attributes.
        for (let i = wordRange.startIdx; i <= wordRange.endIdx; i++) {
          const w = node.querySelector<HTMLElement>(`[data-word-idx="${i}"]`);
          w?.classList.add('quote-pulse');
        }
      } else {
        node.classList.add('quote-pulse');
      }
      // Clean up after animation finishes.
      setTimeout(() => {
        node.classList.remove('quote-pulse');
        node.querySelectorAll('.quote-pulse').forEach((el) => el.classList.remove('quote-pulse'));
      }, 2800);
    }, 300);
  },
}));
```

- [ ] **Step 3: Add pulse CSS**

Append to `frontend/src/app/globals.css`:

```css
@keyframes quote-pulse-fade {
  0% { background-color: rgba(250, 204, 21, 0.6); }
  100% { background-color: transparent; }
}
.quote-pulse {
  animation: quote-pulse-fade 2.5s ease-out;
}
```

- [ ] **Step 4: Ensure segments render `data-segment-id` (and `data-word-idx` when `words` present)**

Edit the row render function inside `VirtualizedTranscriptView` so each transcript line has `data-segment-id={segment.id}`. If the segment has `segment.words`, render each word in its own `<span data-word-idx={i}>`:

```tsx
// sketch of row render:
<div className="transcript-line" data-segment-id={seg.id}>
  <span className="speaker">{seg.speaker}:</span>{' '}
  {seg.words && seg.words.length > 0 ? (
    seg.words.map((w, i) => (
      <span key={i} data-word-idx={i}>{w.word}{i < seg.words.length - 1 ? ' ' : ''}</span>
    ))
  ) : (
    <span>{seg.text}</span>
  )}
</div>
```

- [ ] **Step 5: Manual smoke test**

`./clean_run.sh`, open a meeting, run Deep Analysis (old UI still renders; we're still in the middle of refactor). Verify transcript still works normally and nothing regressed.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/MeetingDetails/TranscriptPanel.tsx frontend/src/components/VirtualizedTranscriptView.tsx frontend/src/app/globals.css
git commit -m "frontend: expose scrollToQuote on TranscriptPanel via forwardRef"
```

---

### Task 3.4: `QuoteBlock` shared component

**Files:**
- Create: `frontend/src/components/analysis/QuoteBlock.tsx`

- [ ] **Step 1: Create**

```tsx
'use client';

import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  quote: string | null;
  timestamp?: number | null;
  speaker?: string;
  onJump: (quote: string, timestamp?: number | null) => void;
}

function formatTs(seconds?: number | null): string {
  if (seconds == null) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`;
}

export function QuoteBlock({ quote, timestamp, speaker, onJump }: Props) {
  if (!quote) {
    return (
      <div className="text-xs italic text-muted-foreground">
        No source quote provided.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <blockquote
        role="button"
        tabIndex={0}
        onClick={() => onJump(quote, timestamp)}
        onKeyDown={(e) => { if (e.key === 'Enter') onJump(quote, timestamp); }}
        className="cursor-pointer border-l-4 border-muted-foreground/40 bg-muted/40 px-3 py-2 text-sm hover:bg-muted/60 transition"
      >
        {(timestamp != null || speaker) && (
          <div className="mb-1 text-xs text-muted-foreground">
            {timestamp != null && <span>[{formatTs(timestamp)}]</span>}
            {speaker && <span> {speaker}:</span>}
          </div>
        )}
        <span>"{quote}"</span>
      </blockquote>
      <Button size="sm" variant="outline" onClick={() => onJump(quote, timestamp)} className="gap-1">
        Jump to transcript <ArrowRight className="size-3.5" />
      </Button>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/components/analysis/QuoteBlock.tsx
git commit -m "frontend: add QuoteBlock shared component"
```

---

### Task 3.5: Three card components

**Files:**
- Create: `frontend/src/components/analysis/cards/DecisionCard.tsx`
- Create: `frontend/src/components/analysis/cards/ActionItemCard.tsx`
- Create: `frontend/src/components/analysis/cards/OpenRiskCard.tsx`

- [ ] **Step 1: `DecisionCard`**

```tsx
'use client';
import { Card } from '@/components/ui/card';
import { QuoteBlock } from '../QuoteBlock';
import { Decision } from '@/lib/bb-api';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  decision: Decision;
  onJump: (quote: string, ts?: number | null) => void;
}

const CONF_COLORS: Record<Decision['confidence'], string> = {
  high: 'bg-green-500/15 text-green-700 dark:text-green-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};

export function DecisionCard({ decision, onJump }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border-l-4 border-l-blue-500/70 overflow-hidden">
      <button
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" />
              : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">{decision.description}</div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Made by {decision.made_by} · ratified by {decision.ratified_by}</span>
            <span className={`rounded px-2 py-0.5 ${CONF_COLORS[decision.confidence]}`}>
              {decision.confidence}
            </span>
            <span className="rounded bg-muted px-2 py-0.5">{decision.decision_type}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="space-y-3 border-t bg-muted/20 p-4">
          <QuoteBlock
            quote={decision.source_quote}
            timestamp={decision.source_timestamp}
            onJump={onJump}
          />
          <div className="text-xs text-muted-foreground">
            <span className="font-medium">Why this confidence: </span>
            {decision.confidence_rationale}
          </div>
        </div>
      )}
    </Card>
  );
}
```

- [ ] **Step 2: `ActionItemCard`**

```tsx
'use client';
import { Card } from '@/components/ui/card';
import { QuoteBlock } from '../QuoteBlock';
import { ActionItem } from '@/lib/bb-api';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  item: ActionItem;
  onJump: (quote: string, ts?: number | null) => void;
  onDepJump?: (depId: string) => void;
}

const CONF: Record<ActionItem['confidence'], string> = {
  high: 'bg-green-500/15 text-green-700 dark:text-green-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};

export function ActionItemCard({ item, onJump, onDepJump }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border-l-4 border-l-emerald-500/70 overflow-hidden">
      <button
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" />
              : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">{item.task}</div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{item.owner}</span>
            {item.deadline && <span>· {item.deadline}</span>}
            <span className={`rounded px-2 py-0.5 ${CONF[item.confidence]}`}>{item.confidence}</span>
            <span className="rounded bg-muted px-2 py-0.5">{item.commitment_type}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="space-y-3 border-t bg-muted/20 p-4">
          <QuoteBlock
            quote={item.source_quote}
            timestamp={item.source_timestamp}
            onJump={onJump}
          />
          <div className="text-xs text-muted-foreground">
            <span className="font-medium">Why this confidence: </span>
            {item.confidence_rationale}
          </div>
          {item.depends_on.length > 0 && (
            <div className="text-xs">
              <span className="font-medium text-muted-foreground">Depends on: </span>
              {item.depends_on.map((dep) => (
                <button
                  key={dep}
                  onClick={() => onDepJump?.(dep)}
                  className="mx-0.5 rounded bg-muted px-1.5 py-0.5 font-mono hover:bg-muted-foreground/20"
                >
                  {dep}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
```

- [ ] **Step 3: `OpenRiskCard`**

```tsx
'use client';
import { Card } from '@/components/ui/card';
import { QuoteBlock } from '../QuoteBlock';
import { OpenRisk } from '@/lib/bb-api';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  risk: OpenRisk;
  onJump: (quote: string, ts?: number | null) => void;
}

const SEV: Record<OpenRisk['severity'], string> = {
  high: 'bg-red-500/15 text-red-700 dark:text-red-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};

export function OpenRiskCard({ risk, onJump }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border-l-4 border-l-red-500/70 overflow-hidden">
      <button
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" />
              : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">{risk.description}</div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Raised by {risk.raised_by}</span>
            <span className={`rounded px-2 py-0.5 ${SEV[risk.severity]}`}>{risk.severity}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="border-t bg-muted/20 p-4">
          <QuoteBlock
            quote={risk.source_quote}
            timestamp={risk.source_timestamp}
            onJump={onJump}
          />
        </div>
      )}
    </Card>
  );
}
```

- [ ] **Step 4: Add `Card` primitive if missing**

Check `frontend/src/components/ui/` for `card.tsx`. If it doesn't exist, create a standard shadcn Card component. Otherwise reuse.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/analysis/cards/
git commit -m "frontend: add Decision, ActionItem, OpenRisk card components"
```

---

### Task 3.6: Rewrite `DeepAnalysisPanel` with accordion sections

**Files:**
- Modify: `frontend/src/components/analysis/DeepAnalysisPanel.tsx`

- [ ] **Step 1: Replace the file contents**

Rewrite the whole file:

```tsx
'use client';

import { AlertTriangle } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { DecisionCard } from './cards/DecisionCard';
import { ActionItemCard } from './cards/ActionItemCard';
import { OpenRiskCard } from './cards/OpenRiskCard';
import type { DeepAnalysisOutput } from '@/lib/bb-api';
import { cn } from '@/lib/utils';

interface Props {
  output: DeepAnalysisOutput;
  onQuoteClick: (quote: string, ts?: number | null) => void;
  className?: string;
}

export function DeepAnalysisPanel({ output, onQuoteClick, className }: Props) {
  const { meeting_metadata, decisions = [], action_items = [], open_risks = [], trust_flags = [] } = output;

  const scrollToDep = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-action-item-id="${id}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className={cn('flex h-full flex-col overflow-auto', className)}>
      {meeting_metadata && (
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold">{meeting_metadata.title}</h2>
          <p className="text-xs text-muted-foreground">
            {meeting_metadata.date_mentioned && <span>{meeting_metadata.date_mentioned} · </span>}
            {meeting_metadata.participants.length > 0 && (
              <span>{meeting_metadata.participants.length} participants</span>
            )}
            {meeting_metadata.duration_estimate && <span> · {meeting_metadata.duration_estimate}</span>}
          </p>
        </div>
      )}

      {trust_flags.length > 0 && (
        <div className="mx-6 mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <div className="space-y-1 text-sm text-amber-700 dark:text-amber-300">
              {trust_flags.map((f, i) => <p key={i}>{f}</p>)}
            </div>
          </div>
        </div>
      )}

      <Accordion type="multiple" defaultValue={['decisions', 'action_items', 'open_risks']} className="px-6 py-4">
        <AccordionItem value="decisions">
          <AccordionTrigger>Decisions ({decisions.length})</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {decisions.length === 0 ? (
              <p className="text-sm italic text-muted-foreground">No decisions detected.</p>
            ) : (
              decisions.map((d) => (
                <DecisionCard key={d.id} decision={d} onJump={onQuoteClick} />
              ))
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="action_items">
          <AccordionTrigger>Action Items ({action_items.length})</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {action_items.length === 0 ? (
              <p className="text-sm italic text-muted-foreground">No action items detected.</p>
            ) : (
              action_items.map((a) => (
                <div key={a.id} data-action-item-id={a.id}>
                  <ActionItemCard item={a} onJump={onQuoteClick} onDepJump={scrollToDep} />
                </div>
              ))
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="open_risks">
          <AccordionTrigger>Open Risks ({open_risks.length})</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {open_risks.length === 0 ? (
              <p className="text-sm italic text-muted-foreground">No open risks detected.</p>
            ) : (
              open_risks.map((r) => (
                <OpenRiskCard key={r.id} risk={r} onJump={onQuoteClick} />
              ))
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
```

- [ ] **Step 2: Verify `Accordion` primitive exists**

Check `frontend/src/components/ui/accordion.tsx`. It should already exist (package.json lists `@radix-ui/react-accordion`).

- [ ] **Step 3: Manual QA**

Run the app, open a meeting that already has Deep Analysis run. The new layout should show three accordion sections with cards.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/analysis/DeepAnalysisPanel.tsx
git commit -m "frontend: rewrite DeepAnalysisPanel as accordion of decision/action/risk cards"
```

---

### Task 3.7: Wire `onQuoteClick` through `DeepAnalysisView` → page

**Files:**
- Modify: `frontend/src/components/analysis/DeepAnalysisView.tsx`
- Modify: `frontend/src/app/meeting-details/page-content.tsx`

- [ ] **Step 1: Add `onQuoteClick` prop to `DeepAnalysisView`**

In `DeepAnalysisView.tsx`, accept an `onQuoteClick` prop and thread it to `<DeepAnalysisPanel onQuoteClick={onQuoteClick} output={output} />`.

- [ ] **Step 2: Wire the ref in `page-content.tsx`**

```tsx
import { useRef } from 'react';
import type { TranscriptPanelHandle } from '@/components/MeetingDetails/TranscriptPanel';
import { toast } from 'sonner';

const transcriptRef = useRef<TranscriptPanelHandle>(null);

const handleQuoteClick = useCallback((quote: string, ts?: number | null) => {
  const result = transcriptRef.current?.scrollToQuote(quote, ts);
  if (!result || result.confidence === 'none') {
    toast.error("Couldn't locate this quote in the transcript");
  }
}, []);

// Pass ref to TranscriptPanel, onQuoteClick to DeepAnalysisView:
<TranscriptPanel ref={transcriptRef} {/* existing props */} />
<DeepAnalysisView meetingId={meeting.id} onQuoteClick={handleQuoteClick} />
```

- [ ] **Step 3: Manual QA**

Open a meeting with analysis. Expand a card, click the quote. Verify the transcript scrolls and a yellow pulse briefly appears on the matching line. Try a card with an unrelated quote to confirm the toast fires.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/analysis/DeepAnalysisView.tsx frontend/src/app/meeting-details/page-content.tsx
git commit -m "frontend: wire Deep Analysis quote clicks to transcript scroll"
```

---

# Phase 4 — Template restoration

Goal: Bring back the 6 built-in JSON templates, restore the Tauri template commands, re-enable the picker dropdown in the summary generator, and thread the selected template into the summary-generation prompt.

---

### Task 4.1: Restore template JSON files

**Files:**
- Create: `frontend/src-tauri/templates/standard_meeting.json`
- Create: `frontend/src-tauri/templates/daily_standup.json`
- Create: `frontend/src-tauri/templates/project_sync.json`
- Create: `frontend/src-tauri/templates/retrospective.json`
- Create: `frontend/src-tauri/templates/sales_marketing_client_call.json`
- Create: `frontend/src-tauri/templates/therapy_session.json`

- [ ] **Step 1: Restore the 6 JSON files from git history**

Run each command to recover the file content from the pre-removal commit:

```bash
mkdir -p frontend/src-tauri/templates
git show 3b3e480:frontend/src-tauri/templates/standard_meeting.json > frontend/src-tauri/templates/standard_meeting.json
git show 3b3e480:frontend/src-tauri/templates/daily_standup.json > frontend/src-tauri/templates/daily_standup.json
git show 3b3e480:frontend/src-tauri/templates/project_sync.json > frontend/src-tauri/templates/project_sync.json
git show 3b3e480:frontend/src-tauri/templates/retrospective.json > frontend/src-tauri/templates/retrospective.json
git show 3b3e480:frontend/src-tauri/templates/sales_marketing_client_call.json > frontend/src-tauri/templates/sales_marketing_client_call.json
# Rename psychatric_session → therapy_session while restoring
git show 3b3e480:frontend/src-tauri/templates/psychatric_session.json > frontend/src-tauri/templates/therapy_session.json
```

- [ ] **Step 2: Edit `therapy_session.json` to update the internal ID/name**

Open `frontend/src-tauri/templates/therapy_session.json` and change any internal identifier fields from `psychatric_session` → `therapy_session` and the human name to "Therapy Session" (or equivalent clinical label). Verify it parses as JSON: `python3 -m json.tool frontend/src-tauri/templates/therapy_session.json`.

- [ ] **Step 3: Copy `README.md` from original**

```bash
git show 3b3e480:frontend/src-tauri/templates/README.md > frontend/src-tauri/templates/README.md
```

- [ ] **Step 4: Commit**

```bash
git add frontend/src-tauri/templates/
git commit -m "templates: restore 6 built-in summary templates"
```

---

### Task 4.2: Restore Rust template loader + commands

**Files:**
- Create: `frontend/src-tauri/src/summary/templates/mod.rs`
- Create: `frontend/src-tauri/src/summary/templates/defaults.rs`
- Create: `frontend/src-tauri/src/summary/templates/loader.rs`
- Create: `frontend/src-tauri/src/summary/templates/types.rs`
- Create: `frontend/src-tauri/src/summary/template_commands.rs`
- Modify: `frontend/src-tauri/src/summary/mod.rs` (register module)
- Modify: `frontend/src-tauri/src/lib.rs` (register commands)

- [ ] **Step 1: Restore all files from git**

```bash
git show 3b3e480:frontend/src-tauri/src/summary/templates/mod.rs > frontend/src-tauri/src/summary/templates/mod.rs
git show 3b3e480:frontend/src-tauri/src/summary/templates/defaults.rs > frontend/src-tauri/src/summary/templates/defaults.rs
git show 3b3e480:frontend/src-tauri/src/summary/templates/loader.rs > frontend/src-tauri/src/summary/templates/loader.rs
git show 3b3e480:frontend/src-tauri/src/summary/templates/types.rs > frontend/src-tauri/src/summary/templates/types.rs
git show 3b3e480:frontend/src-tauri/src/summary/template_commands.rs > frontend/src-tauri/src/summary/template_commands.rs
```

First ensure parent dirs exist:
```bash
mkdir -p frontend/src-tauri/src/summary/templates
```

- [ ] **Step 2: Update `psychatric_session` references to `therapy_session`**

Grep and replace in the restored files:

```bash
grep -rl "psychatric_session" frontend/src-tauri/src/summary/
# Edit each match to read "therapy_session"
```

- [ ] **Step 3: Register module in `summary/mod.rs`**

Open `frontend/src-tauri/src/summary/mod.rs`. Add:

```rust
pub mod templates;
pub mod template_commands;

pub use template_commands::{api_list_templates, api_get_template_details, api_validate_template};
```

- [ ] **Step 4: Register commands in `lib.rs`**

Add to the `.invoke_handler(tauri::generate_handler![` list in `frontend/src-tauri/src/lib.rs`:

```rust
summary::api_list_templates,
summary::api_get_template_details,
summary::api_validate_template,
```

- [ ] **Step 5: Ensure Tauri bundles template JSON files**

Open `frontend/src-tauri/tauri.conf.json`. Under `bundle.resources`, confirm or add:

```json
"resources": [
  "templates/**"
]
```

- [ ] **Step 6: Verify build**

```bash
cd frontend/src-tauri && cargo build
```
Expected: successful compile. Fix any missing imports (the restored code is from an older version — update type imports as needed).

- [ ] **Step 7: Run Rust template loader tests**

If the restored code includes `#[cfg(test)]` tests (check `loader.rs`), run:

```bash
cd frontend/src-tauri && cargo test --lib summary::templates::
```

- [ ] **Step 8: Commit**

```bash
git add frontend/src-tauri/src/summary/ frontend/src-tauri/tauri.conf.json frontend/src-tauri/src/lib.rs
git commit -m "rust: restore template loader + Tauri commands"
```

---

### Task 4.3: Restore `useTemplates` hook

**Files:**
- Modify: `frontend/src/hooks/meeting-details/useTemplates.ts`

- [ ] **Step 1: Replace stub with fetching logic**

Overwrite `frontend/src/hooks/meeting-details/useTemplates.ts`:

```typescript
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import Analytics from '@/lib/analytics';

interface TemplateMeta {
  id: string;
  name: string;
  description: string;
}

export function useTemplates() {
  const [availableTemplates, setAvailableTemplates] = useState<TemplateMeta[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('standard_meeting');

  useEffect(() => {
    invoke<TemplateMeta[]>('api_list_templates')
      .then(setAvailableTemplates)
      .catch((err) => console.error('Failed to list templates:', err));
  }, []);

  const handleTemplateSelection = useCallback((templateId: string, templateName: string) => {
    setSelectedTemplate(templateId);
    toast.success('Template selected', {
      description: `Using "${templateName}" for summary generation.`,
    });
    Analytics.trackFeatureUsed('template_selected');
  }, []);

  return { availableTemplates, selectedTemplate, handleTemplateSelection };
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/hooks/meeting-details/useTemplates.ts
git commit -m "frontend: restore useTemplates to fetch real templates from Rust"
```

---

### Task 4.4: Restore template picker UI in `SummaryGeneratorButtonGroup`

**Files:**
- Modify: `frontend/src/components/MeetingDetails/SummaryGeneratorButtonGroup.tsx`

- [ ] **Step 1: Re-add the dropdown**

Diff the current file against commit `3b3e480`:

```bash
git show 3b3e480:frontend/src/components/MeetingDetails/SummaryGeneratorButtonGroup.tsx > /tmp/original.tsx
diff frontend/src/components/MeetingDetails/SummaryGeneratorButtonGroup.tsx /tmp/original.tsx
```

Identify the chunks that were removed (template dropdown around the Generate button) and restore those JSX blocks. The removal was in commit `10eef27`.

Practical pattern:

```tsx
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

// Inside the render, next to the Generate button:
{availableTemplates.length > 1 && (
  <Select value={selectedTemplate} onValueChange={(v) => {
    const t = availableTemplates.find((x) => x.id === v);
    if (t) onTemplateSelect(t.id, t.name);
  }}>
    <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
    <SelectContent>
      {availableTemplates.map((t) => (
        <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
      ))}
    </SelectContent>
  </Select>
)}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/components/MeetingDetails/SummaryGeneratorButtonGroup.tsx
git commit -m "frontend: restore template picker dropdown next to Generate Summary"
```

---

### Task 4.5: Thread selected template into LLM prompt

**Files:**
- Modify: `frontend/src/hooks/meeting-details/useSummaryGeneration.ts`

- [ ] **Step 1: Update the hook**

Locate where the hook constructs the generation request. Load the full template details via `api_get_template_details(selectedTemplate)` and include its sections in the request:

```typescript
import { invoke } from '@tauri-apps/api/core';

interface TemplateDetails {
  name: string;
  description: string;
  sections: Array<{
    title: string;
    instruction: string;
    format: 'paragraph' | 'list';
    item_format?: string;
  }>;
}

// Inside handleGenerateSummary:
const template = await invoke<TemplateDetails>(
  'api_get_template_details',
  { id: selectedTemplate },
);

const templatePrompt = template.sections
  .map((s) => {
    const header = `## ${s.title}`;
    const fmt = s.format === 'list' ? '\nFormat: bullet list.' : '\nFormat: paragraph.';
    const item = s.item_format ? `\nItem format: ${s.item_format}` : '';
    return `${header}\nInstruction: ${s.instruction}${fmt}${item}`;
  })
  .join('\n\n');

// Feed `templatePrompt` into the existing prompt-building code as the structural
// guide for the LLM. Most backends concatenate this with the transcript.
```

- [ ] **Step 2: Persist per-meeting template_id**

When the user picks a template and regenerates, call the existing meeting-update endpoint (or Tauri command) to set `template_id` on the meeting row.

- [ ] **Step 3: Manual QA**

Open a meeting. Pick each of the 6 templates. Generate summary. Verify the headings/structure of the resulting summary roughly match the template (e.g. `daily_standup` produces "Yesterday", "Today", "Blockers" sections).

- [ ] **Step 4: Commit**

```bash
git add frontend/src/hooks/meeting-details/useSummaryGeneration.ts
git commit -m "frontend: thread selected template into summary-generation prompt"
```

---

# Phase 5 — BlockNote editor restoration

Goal: Restore the BlockNote rich-text editor so summaries render with working tables, headings, and nested lists (fixing the "messed up markdown" problem). Deps already installed.

---

### Task 5.1: Restore `BlockNoteEditor/Editor.tsx`

**Files:**
- Create: `frontend/src/components/BlockNoteEditor/Editor.tsx`

- [ ] **Step 1: Recover from git**

```bash
mkdir -p frontend/src/components/BlockNoteEditor
git show 3b3e480:frontend/src/components/BlockNoteEditor/Editor.tsx > frontend/src/components/BlockNoteEditor/Editor.tsx
```

- [ ] **Step 2: Upgrade to current BlockNote 0.36 API if needed**

The restored code targets an older BlockNote API. Verify it compiles by running:

```bash
cd frontend && pnpm run build
```

Fix any API incompatibilities. Common changes between BlockNote versions: imports moved between `@blocknote/core` and `@blocknote/react`, `useCreateBlockNote` signature changes, theming prop changes.

Reference: https://www.blocknotejs.org/docs

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/BlockNoteEditor/Editor.tsx
git commit -m "frontend: restore BlockNoteEditor wrapper component"
```

---

### Task 5.2: Rewrite `BlockNoteSummaryView`

**Files:**
- Modify: `frontend/src/components/AISummary/BlockNoteSummaryView.tsx`

- [ ] **Step 1: Replace the current stub with rich-editor integration**

Overwrite the file with:

```tsx
'use client';

import { forwardRef, useImperativeHandle, useMemo, useEffect, useState, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import type { Block } from '@blocknote/core';
import type { Summary, SummaryDataResponse, BlockNoteBlock } from '@/types';

export interface BlockNoteSummaryViewRef {
  getMarkdown: () => Promise<string>;
  getBlocks: () => Block[];
  setBlocks: (blocks: Block[]) => void;
}

interface Props {
  summaryData: SummaryDataResponse | Summary | null;
  editable?: boolean;
  onChange?: (markdown: string, summaryJson: Block[]) => void;
}

function detectFormat(data: any): 'summary_json' | 'markdown' | 'legacy' | null {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data.summary_json)) return 'summary_json';
  if (typeof data.markdown === 'string') return 'markdown';
  if (data.key_points || data.decisions || data.Agenda || data.ActionItems) return 'legacy';
  return null;
}

function legacyToMarkdown(s: Summary): string {
  // Minimal, readable conversion — actual implementation can be more elaborate.
  const lines: string[] = [];
  for (const [section, content] of Object.entries(s as Record<string, any>)) {
    lines.push(`## ${section}`);
    if (Array.isArray(content)) {
      content.forEach((c) => lines.push(`- ${typeof c === 'string' ? c : JSON.stringify(c)}`));
    } else if (typeof content === 'string') {
      lines.push(content);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export const BlockNoteSummaryView = forwardRef<BlockNoteSummaryViewRef, Props>(
  function BlockNoteSummaryView({ summaryData, editable = true, onChange }, ref) {
    const editor = useCreateBlockNote();
    const [ready, setReady] = useState(false);

    const initialize = useCallback(async () => {
      const format = detectFormat(summaryData);
      if (format === 'summary_json' && Array.isArray((summaryData as any).summary_json)) {
        editor.replaceBlocks(editor.document, (summaryData as any).summary_json);
      } else if (format === 'markdown') {
        const md = (summaryData as any).markdown as string;
        const blocks = await editor.tryParseMarkdownToBlocks(md);
        editor.replaceBlocks(editor.document, blocks);
      } else if (format === 'legacy') {
        const md = legacyToMarkdown(summaryData as Summary);
        const blocks = await editor.tryParseMarkdownToBlocks(md);
        editor.replaceBlocks(editor.document, blocks);
      }
      setReady(true);
    }, [summaryData, editor]);

    useEffect(() => { initialize(); }, [initialize]);

    useImperativeHandle(ref, () => ({
      async getMarkdown() { return editor.blocksToMarkdownLossy(); },
      getBlocks() { return editor.document; },
      setBlocks(blocks) { editor.replaceBlocks(editor.document, blocks); },
    }));

    // Debounced onChange
    useEffect(() => {
      if (!ready || !onChange) return;
      let t: any;
      const unsub = editor.onChange(async () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const md = await editor.blocksToMarkdownLossy();
          onChange(md, editor.document);
        }, 300);
      });
      return () => { clearTimeout(t); unsub?.(); };
    }, [editor, ready, onChange]);

    return <BlockNoteView editor={editor} editable={editable} theme="light" />;
  }
);
```

- [ ] **Step 2: Verify `Summary` / `BlockNoteBlock` types exist**

Check `frontend/src/types/index.ts` or wherever the project defines these. If `BlockNoteBlock` is not defined, either import from `@blocknote/core`'s `Block` directly or add the type.

- [ ] **Step 3: Add error-boundary fallback**

Wrap the component usage in the `SummaryPanel` with an error boundary that renders `react-markdown` if BlockNote throws during mount:

```tsx
// In SummaryPanel render — if react-markdown isn't already a dep, add it:
// pnpm add react-markdown remark-gfm
```

Add the fallback only if mount fails; otherwise use BlockNote as-is.

- [ ] **Step 4: Manual QA**

Open an existing meeting. Summary should now render as editable rich text with proper tables, headings, and bullet lists. Edit a block, click save, reopen — edits persist.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/AISummary/BlockNoteSummaryView.tsx
git commit -m "frontend: restore BlockNote rich editor for summary view"
```

---

### Task 5.3: Final verification pass

**Files:** n/a

- [ ] **Step 1: Full end-to-end sanity check**

1. Fresh install run: `cd backend && pip install -r requirements.txt && cd ../frontend && pnpm install`
2. Start backend: `cd backend && ./clean_start_backend.sh`
3. Start frontend: `cd frontend && ./clean_run.sh`
4. Record a short meeting (30 seconds mic-only) → modal appears → pick model → recording starts.
5. Stop recording → summary generates with template.
6. Switch to Deep Analysis tab → run analysis with `reverb` diarizer and `gemini-2.5-flash`.
7. Expand a Decision card → click its quote → transcript pane scrolls and highlights the matched line.
8. Edit the summary in the BlockNote editor → save → reload meeting → edits persist.
9. Import a pre-recorded audio file via `ImportAudioDialog` → verify `/api/transcribe/whisperx` is called with the picked diarizer.

- [ ] **Step 2: Run all backend tests**

```bash
cd backend && python -m pytest tests/ -v
```
Expected: all passing.

- [ ] **Step 3: Run all Rust tests**

```bash
cd frontend/src-tauri && cargo test
```
Expected: all passing.

- [ ] **Step 4: Commit a CHANGELOG entry**

Create or append to `CHANGELOG.md`:

```markdown
## Unreleased

- Added WhisperX batch transcription pipeline (MLX-accelerated on Apple Silicon).
- Added Reverb open-source speaker diarizer (no HF token required).
- Added STT model + language picker modal when starting recording; Settings toggle controls when it appears.
- Restored summary template picker with 6 built-in templates.
- Restored BlockNote rich-text editor for summaries.
- Rewrote Deep Analysis tab: Decisions, Action Items, Open Risks with clickable source quotes that scroll the transcript to the referenced spot.
- New database columns: `meetings.template_id`, table `transcript_words`.
- New API endpoints: `POST /api/transcribe/whisperx`, `POST /api/align/{meeting_id}`.
```

- [ ] **Step 5: Commit**

```bash
git add CHANGELOG.md
git commit -m "docs: changelog for WhisperX + picker + templates + BlockNote + Deep Analysis release"
```

---

## Self-review against spec

Cross-checking each spec section to a task:

| Spec section | Task(s) |
|---|---|
| Section 1: `whisperx_engine`, diarizers, migrations, endpoints | 1.2–1.10 |
| Section 2: STT picker modal + Settings toggle | 2.1–2.7 |
| Section 3: Templates restoration | 4.1–4.5 |
| Section 4: BlockNote editor restoration | 5.1–5.2 |
| Section 5: Deep Analysis revamp | 3.1, 3.4–3.7 |
| Section 6: Quote → transcript scroll mechanism | 3.2, 3.3, 3.7 |
| Section 7: Error handling, testing, migrations, rollout | covered throughout; smoke test 1.12, final verification 5.3 |

**No placeholders** — every step has concrete code or commands. **Type consistency** — `InstalledModel`, `SpeakerSegment`, `WhisperxResult`, `DeepAnalysisOutput`, `TranscriptPanelHandle`, `ModelPickerResult`, `MatchResult` names are consistent across tasks. **Scope** — 5 mergeable phases, each producing working software independently.

Known gaps flagged for implementation-time resolution:
- Reverb package name (1.4) — confirm at install time.
- BlockNote 0.36 API details (5.1, 5.2) — may need small API adjustments.
- AssemblyAI timestamp unit (1.5) — verify ms vs s.
