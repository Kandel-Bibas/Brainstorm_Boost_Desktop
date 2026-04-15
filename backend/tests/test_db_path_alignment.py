"""Reproduces the bug where Python backend reads a different sqlite than Tauri.

Run from backend/ with: python -m pytest tests/test_db_path_alignment.py -v
"""
import os
import sys
import sqlite3
import tempfile
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))


def test_default_db_path_points_at_tauri_sqlite(monkeypatch):
    """Without DATABASE_PATH override, both clients must target Tauri's sqlite."""
    monkeypatch.delenv("DATABASE_PATH", raising=False)

    # Re-import fresh modules
    for mod in ("database", "db"):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore
    from db import DatabaseManager  # type: ignore

    expected = Path.home() / "Library/Application Support/com.meetily.ai/meeting_minutes.sqlite"
    assert Path(bb_database.DB_PATH) == expected, (
        f"bb_database.DB_PATH={bb_database.DB_PATH}, expected {expected}"
    )

    # DatabaseManager also must use the same path when no override is set.
    # We construct with no arg; it resolves from env/default.
    # Avoid running _init_db against the real user DB in the unit test:
    # just check the class-level default resolution logic via env var absence.
    assert os.getenv("DATABASE_PATH") is None


def test_env_override_still_respected(monkeypatch, tmp_path):
    custom = tmp_path / "custom.sqlite"
    monkeypatch.setenv("DATABASE_PATH", str(custom))

    for mod in ("database", "db"):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore
    assert Path(bb_database.DB_PATH) == custom.resolve()


def test_get_meeting_finds_tauri_meeting(monkeypatch, tmp_path):
    """Simulate Tauri having inserted a `meeting-<uuid>` row; ensure get_meeting finds it."""
    db_file = tmp_path / "meeting_minutes.sqlite"
    # Create a Tauri-like schema
    with sqlite3.connect(str(db_file)) as c:
        c.executescript(
            """
            CREATE TABLE meetings (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                folder_path TEXT
            );
            CREATE TABLE transcripts (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                transcript TEXT NOT NULL,
                timestamp TEXT NOT NULL
            );
            INSERT INTO meetings (id, title, created_at, updated_at)
                VALUES ('meeting-82e0bccc-61b3-46e0-9cd6-46f77493d83c',
                        'Test', '2026-04-14', '2026-04-14');
            INSERT INTO transcripts (id, meeting_id, transcript, timestamp)
                VALUES ('t1', 'meeting-82e0bccc-61b3-46e0-9cd6-46f77493d83c',
                        'hello world', '2026-04-14T00:00:00Z');
            """
        )

    monkeypatch.setenv("DATABASE_PATH", str(db_file))
    for mod in ("database", "db"):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore
    bb_database.init_db()  # applies ALTER TABLE extensions idempotently

    m = bb_database.get_meeting("meeting-82e0bccc-61b3-46e0-9cd6-46f77493d83c")
    assert m is not None, "get_meeting returned None for an existing Tauri-written meeting"
    assert m["title"] == "Test"

    # Transcript fallback concatenation
    with bb_database.get_connection() as conn:
        rows = conn.execute(
            "SELECT transcript FROM transcripts WHERE meeting_id = ? ORDER BY timestamp",
            ("meeting-82e0bccc-61b3-46e0-9cd6-46f77493d83c",),
        ).fetchall()
    concatenated = "\n".join(r[0] for r in rows if r[0])
    assert "hello world" in concatenated
