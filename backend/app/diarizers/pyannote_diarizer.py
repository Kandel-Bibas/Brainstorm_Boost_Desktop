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
