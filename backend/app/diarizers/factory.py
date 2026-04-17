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
    """Run primary; on exception, try each fallback in order.

    Returns (segments, name_of_diarizer_that_succeeded).
    Raises RuntimeError if all fail.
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
