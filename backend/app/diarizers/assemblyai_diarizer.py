from __future__ import annotations

import logging
from pathlib import Path

from .base import Diarizer, SpeakerSegment

logger = logging.getLogger(__name__)


def _transcribe_with_speakers(audio: Path) -> list[dict]:
    """Call AssemblyAI with speaker labels. Isolated for tests."""
    from app.assemblyai_engine import diarize_audio_file_cloud
    return diarize_audio_file_cloud(audio)


class AssemblyAIDiarizer(Diarizer):
    async def diarize(
        self,
        audio: Path,
        num_speakers: int | None = None,
    ) -> list[SpeakerSegment]:
        # num_speakers hint not passed — accepting a hint would require changing
        # the existing assemblyai_engine contract. AssemblyAI auto-detects.
        utts = _transcribe_with_speakers(audio)
        return [
            SpeakerSegment(
                speaker=u["speaker"],
                start=float(u["start"]) / 1000.0,
                end=float(u["end"]) / 1000.0,
            )
            for u in utts
        ]
