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
