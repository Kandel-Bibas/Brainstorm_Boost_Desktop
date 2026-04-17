from pathlib import Path
from unittest.mock import patch

import pytest

from app.whisperx_engine import (
    transcribe_and_diarize,
    WhisperxResult,
    WhisperxSegment,
    WhisperxWord,
)
from app.diarizers.base import SpeakerSegment


@pytest.mark.asyncio
async def test_result_dataclass_shape():
    r = WhisperxResult(
        segments=[
            WhisperxSegment(
                start=0.0, end=2.0, text="hello world", speaker="A",
                words=[
                    WhisperxWord(word="hello", start=0.0, end=0.8),
                    WhisperxWord(word="world", start=0.9, end=2.0),
                ],
            )
        ],
        speakers=["A"],
        language="en",
    )
    assert r.segments[0].text == "hello world"
    assert r.segments[0].words[0].word == "hello"
    assert r.speakers == ["A"]


@pytest.mark.asyncio
async def test_pipeline_assembly(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    fake_whisper = {
        "segments": [
            {"start": 0.0, "end": 2.0, "text": "hello world"},
            {"start": 2.0, "end": 4.0, "text": "how are you"},
        ],
        "language": "en",
    }
    fake_aligned = {
        "segments": [
            {"start": 0.0, "end": 2.0, "text": "hello world",
             "words": [
                 {"word": "hello", "start": 0.0, "end": 0.8},
                 {"word": "world", "start": 0.9, "end": 2.0},
             ]},
            {"start": 2.0, "end": 4.0, "text": "how are you",
             "words": [
                 {"word": "how", "start": 2.0, "end": 2.3},
                 {"word": "are", "start": 2.4, "end": 2.7},
                 {"word": "you", "start": 2.8, "end": 4.0},
             ]},
        ],
    }
    fake_speakers = [
        SpeakerSegment("A", 0.0, 2.0),
        SpeakerSegment("B", 2.0, 4.0),
    ]

    with (
        patch("app.whisperx_engine._run_mlx_whisper", return_value=fake_whisper),
        patch("app.whisperx_engine._run_alignment", return_value=fake_aligned),
        patch("app.whisperx_engine.diarize_with_fallback",
              return_value=(fake_speakers, "reverb")),
    ):
        result = await transcribe_and_diarize(
            audio, model_size="large-v3", language=None, diarizer="reverb",
        )

    assert len(result.segments) == 2
    assert result.segments[0].speaker == "A"
    assert result.segments[1].speaker == "B"
    assert result.segments[0].words[0].word == "hello"
    assert result.language == "en"
    assert set(result.speakers) == {"A", "B"}


@pytest.mark.asyncio
async def test_alignment_failure_falls_back_to_chunk_timestamps(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    fake_whisper = {"segments": [{"start": 0.0, "end": 2.0, "text": "hi"}], "language": "en"}

    with (
        patch("app.whisperx_engine._run_mlx_whisper", return_value=fake_whisper),
        patch("app.whisperx_engine._run_alignment",
              side_effect=RuntimeError("alignment model missing")),
        patch("app.whisperx_engine.diarize_with_fallback",
              return_value=([SpeakerSegment("A", 0.0, 2.0)], "reverb")),
    ):
        result = await transcribe_and_diarize(audio)

    assert result.segments[0].words == []
    assert result.segments[0].start == 0.0
    assert result.segments[0].end == 2.0
