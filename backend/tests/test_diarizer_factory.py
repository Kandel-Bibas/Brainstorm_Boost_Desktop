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
