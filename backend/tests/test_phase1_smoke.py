from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.diarizers.base import SpeakerSegment

client = TestClient(app)


def test_end_to_end_transcribe_job_mocked(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"dummy")

    fake_whisper = {
        "segments": [{"start": 0.0, "end": 1.0, "text": "smoke test"}],
        "language": "en",
    }
    fake_aligned = {
        "segments": [{
            "start": 0.0, "end": 1.0, "text": "smoke test",
            "words": [
                {"word": "smoke", "start": 0.0, "end": 0.5},
                {"word": "test", "start": 0.5, "end": 1.0},
            ],
        }]
    }

    with (
        patch("app.whisperx_engine._run_mlx_whisper", return_value=fake_whisper),
        patch("app.whisperx_engine._run_alignment", return_value=fake_aligned),
        patch("app.whisperx_engine.diarize_with_fallback",
              return_value=([SpeakerSegment("A", 0.0, 1.0)], "reverb")),
    ):
        r = client.post("/api/transcribe/whisperx", json={
            "file_path": str(audio),
            "model_size": "large-v3",
            "diarizer": "reverb",
        })
        assert r.status_code == 200
        job_id = r.json()["job_id"]

        import time; time.sleep(0.3)
        status = client.get(f"/api/transcribe/whisperx/{job_id}").json()

    assert status["status"] == "complete"
    assert len(status["result"]["segments"]) == 1
    assert status["result"]["segments"][0]["speaker"] == "A"
    assert len(status["result"]["segments"][0]["words"]) == 2
