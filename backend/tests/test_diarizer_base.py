from pathlib import Path
import pytest
from app.diarizers.base import Diarizer, SpeakerSegment


class FakeDiarizer(Diarizer):
    async def diarize(self, audio: Path, num_speakers=None):
        return [SpeakerSegment(speaker="SPEAKER_00", start=0.0, end=1.0)]


@pytest.mark.asyncio
async def test_speaker_segment_fields():
    seg = SpeakerSegment(speaker="A", start=0.0, end=2.5)
    assert seg.speaker == "A"
    assert seg.start == 0.0
    assert seg.end == 2.5


@pytest.mark.asyncio
async def test_diarizer_interface_enforced():
    with pytest.raises(TypeError):
        Diarizer()


@pytest.mark.asyncio
async def test_fake_diarizer_implements_interface():
    d = FakeDiarizer()
    out = await d.diarize(Path("/tmp/dummy.wav"))
    assert len(out) == 1
    assert out[0].speaker == "SPEAKER_00"
