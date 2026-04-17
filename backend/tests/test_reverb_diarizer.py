from pathlib import Path
from unittest.mock import patch

import pytest

from app.diarizers.reverb_diarizer import ReverbDiarizer
from app.diarizers.base import SpeakerSegment


@pytest.mark.asyncio
async def test_reverb_no_token_required(tmp_path):
    """Reverb should not require any HF token or env var."""
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    fake_output = [
        {"speaker": "SPEAKER_00", "start": 0.0, "end": 1.0},
        {"speaker": "SPEAKER_01", "start": 1.0, "end": 2.0},
    ]
    with patch("app.diarizers.reverb_diarizer._run_reverb") as run:
        run.return_value = fake_output
        d = ReverbDiarizer()
        out = await d.diarize(audio)

    assert out == [
        SpeakerSegment("SPEAKER_00", 0.0, 1.0),
        SpeakerSegment("SPEAKER_01", 1.0, 2.0),
    ]


@pytest.mark.asyncio
async def test_reverb_passes_num_speakers_hint(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    with patch("app.diarizers.reverb_diarizer._run_reverb") as run:
        run.return_value = []
        d = ReverbDiarizer()
        await d.diarize(audio, num_speakers=3)

    run.assert_called_once_with(audio, 3)
