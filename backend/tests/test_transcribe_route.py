from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_start_transcribe_returns_job_id(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")
    with patch("app.routes.transcribe._start_job") as start:
        start.return_value = "job-123"
        r = client.post(
            "/api/transcribe/whisperx",
            json={
                "file_path": str(audio),
                "model_size": "large-v3",
                "language": None,
                "diarizer": "reverb",
                "num_speakers": None,
            },
        )
    assert r.status_code == 200
    assert r.json() == {"job_id": "job-123"}


def test_progress_returns_job_state():
    with patch("app.routes.transcribe._get_job_state") as get:
        get.return_value = {
            "job_id": "job-123",
            "status": "running",
            "stage": "aligning",
            "progress": 0.5,
        }
        r = client.get("/api/transcribe/whisperx/job-123")
    assert r.status_code == 200
    assert r.json()["stage"] == "aligning"
