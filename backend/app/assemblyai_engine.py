"""AssemblyAI Universal-3 Pro — cloud STT + diarization in one call.

Uploads a local audio file, requests transcription with speaker labels, polls
until complete, and returns utterances in the same shape as stt_engine.py so
the downstream pipeline doesn't need to care which provider ran.
"""

from __future__ import annotations

import logging
import os
import time
from pathlib import Path

import requests

logger = logging.getLogger(__name__)

BASE_URL = "https://api.assemblyai.com"
POLL_INTERVAL_S = 3
POLL_TIMEOUT_S = 20 * 60  # 20 min cap on any single job


def _api_key() -> str:
    # Re-read .env at call time so newly-added keys take effect without a full
    # uvicorn restart (watchdog reload doesn't re-source the env).
    try:
        from dotenv import load_dotenv
        load_dotenv(override=False)
    except ImportError:
        pass
    key = os.getenv("ASSEMBLYAI_API_KEY")
    if not key:
        raise RuntimeError(
            "ASSEMBLYAI_API_KEY not set. Get a key at "
            "https://www.assemblyai.com/dashboard and add it to backend/.env"
        )
    return key


def _format_timestamp(ms: int) -> str:
    seconds = int(ms // 1000)
    return f"{seconds // 3600:02d}:{(seconds % 3600) // 60:02d}:{seconds % 60:02d}"


def _upload(file_path: Path) -> str:
    headers = {"authorization": _api_key()}
    with file_path.open("rb") as f:
        r = requests.post(f"{BASE_URL}/v2/upload", headers=headers, data=f, timeout=300)
    r.raise_for_status()
    return r.json()["upload_url"]


def diarize_audio_file_cloud(file_path: Path) -> list[dict]:
    """Transcribe + diarize via AssemblyAI Universal-3 Pro.

    Returns the same shape as stt_engine.diarize_audio_file:
      [{"speaker": "SPEAKER_A", "text": "...", "timestamp": "HH:MM:SS",
        "format_detected": "audio"}, ...]
    """
    headers = {"authorization": _api_key()}

    logger.info("AssemblyAI: uploading %s", file_path)
    audio_url = _upload(file_path)

    config = {
        "audio_url": audio_url,
        "speech_models": ["universal-3-pro"],
        "speaker_labels": True,
        "language_detection": True,
        "temperature": 0,
    }
    r = requests.post(f"{BASE_URL}/v2/transcript", json=config, headers=headers, timeout=60)
    if not r.ok:
        # Surface AssemblyAI's actual validation message for easier debugging.
        try:
            detail = r.json()
        except ValueError:
            detail = r.text
        raise RuntimeError(f"AssemblyAI rejected transcript request ({r.status_code}): {detail}")
    transcript_id = r.json()["id"]
    logger.info("AssemblyAI: job queued id=%s", transcript_id)

    poll_url = f"{BASE_URL}/v2/transcript/{transcript_id}"
    deadline = time.time() + POLL_TIMEOUT_S
    while True:
        if time.time() > deadline:
            raise RuntimeError("AssemblyAI job timed out after 20 minutes")
        pr = requests.get(poll_url, headers=headers, timeout=30)
        pr.raise_for_status()
        data = pr.json()
        status = data.get("status")
        if status == "completed":
            break
        if status == "error":
            raise RuntimeError(f"AssemblyAI failed: {data.get('error')}")
        time.sleep(POLL_INTERVAL_S)

    # AssemblyAI returns `utterances` with speaker + text + start/end (ms).
    utterances_raw = data.get("utterances") or []
    if not utterances_raw:
        # Fallback: use word-level speaker labels to stitch utterances.
        return _stitch_from_words(data.get("words") or [])

    out = []
    for u in utterances_raw:
        speaker_label = u.get("speaker") or "Unknown"
        # Normalize to SPEAKER_XX shape to match pyannote's output.
        if speaker_label and not speaker_label.startswith("SPEAKER_"):
            speaker_label = f"SPEAKER_{speaker_label}"
        out.append({
            "speaker": speaker_label,
            "text": (u.get("text") or "").strip(),
            "timestamp": _format_timestamp(u.get("start") or 0),
            "start": (u.get("start") or 0) / 1000.0,
            "end": (u.get("end") or 0) / 1000.0,
            "format_detected": "audio",
        })
    logger.info("AssemblyAI: returned %d utterances", len(out))
    return out


def _stitch_from_words(words: list[dict]) -> list[dict]:
    if not words:
        return []
    utterances = []
    current = None
    for w in words:
        spk = w.get("speaker") or "Unknown"
        if current and current["speaker"] == spk:
            current["text"] += " " + w.get("text", "")
            current["end"] = (w.get("end") or 0) / 1000.0
        else:
            if current:
                utterances.append(current)
            current = {
                "speaker": f"SPEAKER_{spk}" if not str(spk).startswith("SPEAKER_") else spk,
                "text": w.get("text", ""),
                "timestamp": _format_timestamp(w.get("start") or 0),
                "start": (w.get("start") or 0) / 1000.0,
                "end": (w.get("end") or 0) / 1000.0,
                "format_detected": "audio",
            }
    if current:
        utterances.append(current)
    return utterances
