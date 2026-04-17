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
        audio = tmp_path / "a.wav"
        audio.write_bytes(b"")
        segments = await d.diarize(audio)

    assert len(segments) == 2
    assert segments[0] == SpeakerSegment("SPEAKER_00", 0.0, 1.2)
    assert segments[1] == SpeakerSegment("SPEAKER_01", 1.2, 2.5)
