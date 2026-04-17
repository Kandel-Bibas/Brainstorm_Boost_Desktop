"""Batch transcription + word-level alignment + diarization, Apple-MLX-first.

On Apple Silicon: uses mlx-whisper (GPU + Neural Engine).
Elsewhere: falls back to faster-whisper on MPS/CPU.

Output shape is a *superset* of stt_engine.diarize_audio_file.
"""
from __future__ import annotations

import logging
import platform
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Literal

from .diarizers.factory import diarize_with_fallback

logger = logging.getLogger(__name__)


@dataclass
class WhisperxWord:
    word: str
    start: float
    end: float


@dataclass
class WhisperxSegment:
    start: float
    end: float
    text: str
    speaker: str = "Unknown"
    words: list[WhisperxWord] = field(default_factory=list)


@dataclass
class WhisperxResult:
    segments: list[WhisperxSegment]
    speakers: list[str]
    language: str


def _is_apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def _run_mlx_whisper(audio: Path, model_size: str, language: str | None) -> dict:
    """Run mlx-whisper on Apple silicon; fall back to faster-whisper elsewhere."""
    if _is_apple_silicon():
        try:
            import mlx_whisper
        except ImportError:
            logger.warning("mlx-whisper not installed; falling back to faster-whisper")
        else:
            result = mlx_whisper.transcribe(
                str(audio),
                path_or_hf_repo=f"mlx-community/whisper-{model_size}-mlx",
                language=language,
            )
            return {
                "segments": [
                    {"start": s["start"], "end": s["end"], "text": s["text"]}
                    for s in result["segments"]
                ],
                "language": result.get("language", language or "en"),
            }

    from faster_whisper import WhisperModel
    model = WhisperModel(model_size, device="auto", compute_type="auto")
    segments, info = model.transcribe(str(audio), language=language)
    return {
        "segments": [
            {"start": s.start, "end": s.end, "text": s.text}
            for s in segments
        ],
        "language": info.language,
    }


def _run_alignment(audio: Path, whisper_out: dict, language: str) -> dict:
    """Run WhisperX word-level forced alignment."""
    import whisperx
    import torch

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model_a, metadata = whisperx.load_align_model(language_code=language, device=device)
    aligned = whisperx.align(
        whisper_out["segments"],
        model_a,
        metadata,
        str(audio),
        device=device,
        return_char_alignments=False,
    )
    return aligned


async def transcribe_and_diarize(
    audio_path: Path,
    model_size: str = "large-v3",
    language: str | None = None,
    diarizer: Literal["pyannote", "reverb", "assemblyai"] = "pyannote",
    num_speakers: int | None = None,
    progress_cb: Callable[[str, float], None] | None = None,
) -> WhisperxResult:
    """End-to-end: MLX transcription → alignment → diarization → merge."""

    def report(stage: str, frac: float):
        if progress_cb:
            progress_cb(stage, frac)

    report("transcribing", 0.0)
    whisper_out = _run_mlx_whisper(audio_path, model_size, language)
    detected_language = whisper_out["language"]
    report("transcribing", 0.5)

    word_by_segment: dict[int, list[WhisperxWord]] = {}
    try:
        aligned = _run_alignment(audio_path, whisper_out, detected_language)
        for idx, seg in enumerate(aligned["segments"]):
            word_by_segment[idx] = [
                WhisperxWord(word=w["word"], start=float(w["start"]), end=float(w["end"]))
                for w in seg.get("words", [])
                if "start" in w and "end" in w
            ]
        report("aligning", 0.75)
    except Exception as exc:
        logger.warning("alignment failed; proceeding with chunk timestamps: %s", exc)

    fallback = (
        ["reverb", "pyannote", "assemblyai"]
        if diarizer == "pyannote"
        else ["pyannote", "reverb", "assemblyai"]
    )
    fallback = [d for d in fallback if d != diarizer]
    speaker_segs, used_diarizer = await diarize_with_fallback(
        diarizer, audio_path, num_speakers=num_speakers, fallback_order=fallback,
    )
    report("diarizing", 1.0)

    merged: list[WhisperxSegment] = []
    for idx, s in enumerate(whisper_out["segments"]):
        mid = (s["start"] + s["end"]) / 2
        speaker = "Unknown"
        for sp in speaker_segs:
            if sp.start <= mid <= sp.end:
                speaker = sp.speaker
                break
        merged.append(WhisperxSegment(
            start=float(s["start"]),
            end=float(s["end"]),
            text=s["text"].strip(),
            speaker=speaker,
            words=word_by_segment.get(idx, []),
        ))

    speakers = sorted({m.speaker for m in merged})
    return WhisperxResult(segments=merged, speakers=speakers, language=detected_language)
