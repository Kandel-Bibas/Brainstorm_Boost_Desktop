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
