from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_align_returns_404_when_meeting_missing():
    with patch("app.routes.transcribe._get_meeting_audio", return_value=None):
        r = client.post("/api/align/nonexistent")
    assert r.status_code == 404


def test_align_returns_job_id_when_meeting_found(tmp_path):
    audio = tmp_path / "a.wav"
    audio.write_bytes(b"")

    with (
        patch("app.routes.transcribe._get_meeting_audio", return_value=audio),
        patch("app.routes.transcribe._start_align_job", return_value="align-xyz"),
    ):
        r = client.post("/api/align/meeting-42")

    assert r.status_code == 200
    assert r.json() == {"job_id": "align-xyz"}
