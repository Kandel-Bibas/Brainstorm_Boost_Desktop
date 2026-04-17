from __future__ import annotations

import logging
from pathlib import Path

from .base import Diarizer, SpeakerSegment

logger = logging.getLogger(__name__)


def _run_reverb(audio: Path, num_speakers: int | None) -> list[dict]:
    """Call into reverb-diarize. Isolated so tests can monkey-patch it.

    Returns a list of {speaker, start, end} dicts.

    IMPLEMENTATION NOTE: At install time verify the exact package name from
    https://github.com/revdotcom/reverb. If the import path differs, update
    only this function — the rest of the module stays stable.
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
