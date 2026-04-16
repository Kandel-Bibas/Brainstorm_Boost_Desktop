from __future__ import annotations

import asyncio
import logging
from pathlib import Path

logger = logging.getLogger(__name__)

_whisper_models: dict[str, object] = {}
_diarization_pipeline = None


def _get_whisper_model(model_size: str = "medium"):
    global _whisper_models
    if model_size not in _whisper_models:
        from faster_whisper import WhisperModel
        _whisper_models[model_size] = WhisperModel(
            model_size,
            device="auto",
            compute_type="auto",
        )
    return _whisper_models[model_size]


def _get_diarization_pipeline():
    global _diarization_pipeline
    if _diarization_pipeline is None:
        import os
        from dotenv import load_dotenv
        from pyannote.audio import Pipeline
        load_dotenv()
        hf_token = os.getenv("HF_TOKEN")
        if not hf_token:
            raise ValueError(
                "HF_TOKEN environment variable required for speaker diarization. "
                "Accept the pyannote model license at https://huggingface.co/pyannote/speaker-diarization-3.1 "
                "and set HF_TOKEN in your .env file."
            )
        try:
            _diarization_pipeline = Pipeline.from_pretrained(
                "pyannote/speaker-diarization-3.1",
                use_auth_token=hf_token,
            )
        except TypeError:
            _diarization_pipeline = Pipeline.from_pretrained(
                "pyannote/speaker-diarization-3.1",
                token=hf_token,
            )
    return _diarization_pipeline


def align_segments(
    whisper_segments: list[dict],
    speaker_segments: list[dict],
) -> list[dict]:
    """Align whisper text segments with pyannote speaker labels.

    For each whisper segment, find the speaker segment that overlaps
    the most with it (by midpoint matching).
    """
    if not whisper_segments:
        return []

    aligned = []
    for ws in whisper_segments:
        midpoint = (ws["start"] + ws["end"]) / 2
        speaker = "Unknown"
        for ss in speaker_segments:
            if ss["start"] <= midpoint <= ss["end"]:
                speaker = ss["speaker"]
                break
        aligned.append({
            "start": ws["start"],
            "end": ws["end"],
            "text": ws["text"].strip(),
            "speaker": speaker,
        })
    return aligned


def format_as_utterances(aligned: list[dict]) -> list[dict]:
    """Convert aligned segments to utterance format, merging consecutive same-speaker segments."""
    if not aligned:
        return []

    merged = [aligned[0].copy()]
    for seg in aligned[1:]:
        if seg["speaker"] == merged[-1]["speaker"]:
            merged[-1]["text"] += " " + seg["text"]
            merged[-1]["end"] = seg["end"]
        else:
            merged.append(seg.copy())

    utterances = []
    for seg in merged:
        seconds = int(seg["start"])
        ts = f"{seconds // 3600:02d}:{(seconds % 3600) // 60:02d}:{seconds % 60:02d}"
        utterances.append({
            "speaker": seg["speaker"],
            "text": seg["text"],
            "timestamp": ts,
            "format_detected": "audio",
        })
    return utterances


def _ensure_wav_for_pyannote(file_path: Path) -> Path:
    """Transcode arbitrary audio to 16kHz mono WAV so pyannote can read it
    cleanly. Returns the original path if it's already a compatible WAV."""
    import subprocess, shutil, tempfile
    if file_path.suffix.lower() == ".wav":
        return file_path
    if not shutil.which("ffmpeg"):
        logger.warning("ffmpeg not found; passing %s directly to pyannote", file_path)
        return file_path
    out = Path(tempfile.gettempdir()) / f"{file_path.stem}.pyannote.wav"
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(file_path),
             "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(out)],
            check=True, capture_output=True,
        )
        logger.info("Transcoded %s → %s for pyannote", file_path.name, out)
        return out
    except subprocess.CalledProcessError as e:
        logger.warning("ffmpeg transcode failed (%s); using original file", e.stderr[:200] if e.stderr else e)
        return file_path


def transcribe_file(
    file_path: Path,
    model_size: str = "medium",
    num_speakers: int | None = None,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
) -> list[dict]:
    """Transcribe an audio file with speaker diarization.

    Pass `num_speakers` when you know the exact count — pyannote's default
    clustering massively undersegments on short recordings without a hint.
    """
    model = _get_whisper_model(model_size)
    segments, info = model.transcribe(str(file_path), beam_size=5)

    whisper_segments = []
    for seg in segments:
        whisper_segments.append({
            "start": seg.start,
            "end": seg.end,
            "text": seg.text,
        })

    # Speaker diarization. Pyannote is finicky about MP3/MP4 sample counts —
    # transcode to 16kHz mono WAV first to avoid "resulted in N samples
    # instead of the expected M" errors.
    wav_path = _ensure_wav_for_pyannote(file_path)
    try:
        pipeline = _get_diarization_pipeline()
        pipe_kwargs = {}
        if num_speakers:
            pipe_kwargs["num_speakers"] = int(num_speakers)
        else:
            if min_speakers:
                pipe_kwargs["min_speakers"] = int(min_speakers)
            if max_speakers:
                pipe_kwargs["max_speakers"] = int(max_speakers)
        diarization = pipeline(str(wav_path), **pipe_kwargs)
        speaker_segments = []
        for turn, _, speaker in diarization.itertracks(yield_label=True):
            speaker_segments.append({
                "start": turn.start,
                "end": turn.end,
                "speaker": speaker,
            })
    except (ValueError, Exception):
        logger.warning("Speaker diarization failed, assigning all to Unknown", exc_info=True)
        # If diarization fails (no HF_TOKEN, etc.), assign all to Unknown
        speaker_segments = [{
            "start": 0.0,
            "end": whisper_segments[-1]["end"] if whisper_segments else 0.0,
            "speaker": "Unknown",
        }]

    aligned = align_segments(whisper_segments, speaker_segments)
    return format_as_utterances(aligned)


async def transcribe_file_async(file_path: Path, model_size: str = "medium") -> list[dict]:
    """Async wrapper — runs transcription in a thread to avoid blocking the event loop."""
    return await asyncio.to_thread(transcribe_file, file_path, model_size)


# --- Live audio chunk transcription (no diarization) ---

def transcribe_chunk(audio_bytes: bytes, model_size: str = "base") -> str:
    """Transcribe a raw audio chunk (WAV bytes) without diarization.

    Uses a smaller model by default for low-latency live use.
    """
    import tempfile, os
    tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    try:
        tmp.write(audio_bytes)
        tmp.close()
        model = _get_whisper_model(model_size)
        segments, _ = model.transcribe(tmp.name, beam_size=1)
        text = " ".join(seg.text.strip() for seg in segments)
        return text
    finally:
        os.unlink(tmp.name)


def diarize_audio_file(
    file_path: Path,
    model_size: str = "medium",
    num_speakers: int | None = None,
    min_speakers: int | None = None,
    max_speakers: int | None = None,
) -> list[dict]:
    """Full transcription + diarization pass (same as transcribe_file).

    Intended for end-of-session processing where accuracy matters more than speed.
    """
    return transcribe_file(
        file_path, model_size,
        num_speakers=num_speakers,
        min_speakers=min_speakers,
        max_speakers=max_speakers,
    )


def unload_models():
    """Free STT models from memory."""
    global _whisper_models, _diarization_pipeline
    _whisper_models = {}
    _diarization_pipeline = None
