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


# --- Align-backfill endpoint (own router so URL is /api/align/...) -----------

align_router = APIRouter(prefix="/api", tags=["align"])


def _get_meeting_audio(meeting_id: str):
    """Return Path to meeting's recorded audio, or None if missing."""
    from app.database import DB_PATH
    import sqlite3

    conn = sqlite3.connect(str(DB_PATH))
    try:
        # Try the standard column name first
        row = conn.execute(
            "SELECT folder_path FROM meetings WHERE id = ?", (meeting_id,)
        ).fetchone()
        if row and row[0]:
            # folder_path is the directory; look for .wav or .mp3 inside
            audio_dir = Path(row[0])
            for ext in [".wav", ".mp3", ".m4a"]:
                audio_file = audio_dir / f"recording{ext}"
                if audio_file.exists():
                    return audio_file
            # If no standard name, try the first audio file in the directory
            if audio_dir.exists():
                for audio_ext in [".wav", ".mp3", ".m4a"]:
                    for f in audio_dir.glob(f"*{audio_ext}"):
                        return f
    except sqlite3.OperationalError:
        pass
    finally:
        conn.close()
    return None


def _start_align_job(meeting_id: str, audio_path: Path) -> str:
    job_id = f"align-{uuid.uuid4().hex[:8]}"
    _jobs[job_id] = {"job_id": job_id, "status": "pending", "meeting_id": meeting_id}

    async def runner():
        _jobs[job_id].update(status="running")
        try:
            from app.whisperx_engine import _run_mlx_whisper, _run_alignment
            from app.database import DB_PATH
            import sqlite3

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

            # Save words to database
            conn = sqlite3.connect(str(DB_PATH))
            conn.executemany(
                "INSERT INTO transcript_words (segment_id, meeting_id, word, start_ms, end_ms) "
                "VALUES (0, ?, ?, ?, ?)",
                [(meeting_id, w["word"], w["start_ms"], w["end_ms"]) for w in words],
            )
            conn.commit()
            conn.close()

            _jobs[job_id].update(status="complete", word_count=len(words))
        except Exception as exc:
            logger.exception("align job %s failed", job_id)
            _jobs[job_id].update(status="failed", error=str(exc))

    asyncio.create_task(runner())
    return job_id


@align_router.post("/align/{meeting_id}")
async def align_meeting(meeting_id: str):
    audio = _get_meeting_audio(meeting_id)
    if audio is None:
        raise HTTPException(404, f"no audio found for meeting {meeting_id}")
    job_id = _start_align_job(meeting_id, audio)
    return {"job_id": job_id}
