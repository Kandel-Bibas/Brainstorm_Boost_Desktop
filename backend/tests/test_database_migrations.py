"""Test database migrations for template_id column and transcript_words table.

Run from backend/ with: python -m pytest tests/test_database_migrations.py -v
"""
import os
import sys
import sqlite3
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))


def test_meetings_has_template_id_column(monkeypatch, tmp_path):
    """Verify template_id column is added to meetings table."""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))

    # Re-import fresh module to pick up new DATABASE_PATH
    for mod in ("database",):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore

    # Apply migrations
    bb_database.init_db()

    # Verify column exists
    conn = sqlite3.connect(str(db_path))
    cols = {row[1] for row in conn.execute("PRAGMA table_info(meetings)")}
    conn.close()
    assert "template_id" in cols, f"template_id not found in meetings columns: {cols}"


def test_transcript_words_table_exists(monkeypatch, tmp_path):
    """Verify transcript_words table is created with correct schema."""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))

    # Re-import fresh module
    for mod in ("database",):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore

    # Apply migrations
    bb_database.init_db()

    # Verify table exists
    conn = sqlite3.connect(str(db_path))
    tables = {
        r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        )
    }
    conn.close()
    assert "transcript_words" in tables, f"transcript_words table not found in: {tables}"


def test_transcript_words_has_correct_columns(monkeypatch, tmp_path):
    """Verify transcript_words table has all required columns."""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))

    # Re-import fresh module
    for mod in ("database",):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore

    # Apply migrations
    bb_database.init_db()

    # Verify columns exist
    conn = sqlite3.connect(str(db_path))
    cols = {row[1] for row in conn.execute("PRAGMA table_info(transcript_words)")}
    conn.close()

    required = {"id", "segment_id", "meeting_id", "word", "start_ms", "end_ms"}
    assert required.issubset(cols), f"Missing columns in transcript_words: {required - cols}"


def test_transcript_words_index_exists(monkeypatch, tmp_path):
    """Verify idx_transcript_words_segment index is created."""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))

    # Re-import fresh module
    for mod in ("database",):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore

    # Apply migrations
    bb_database.init_db()

    # Verify index exists
    conn = sqlite3.connect(str(db_path))
    indexes = {
        r[1] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='transcript_words'"
        )
    }
    conn.close()
    assert (
        "idx_transcript_words_segment" in indexes
    ), f"Index not found in: {indexes}"


def test_migration_idempotent(monkeypatch, tmp_path):
    """Verify migrations can be run multiple times without error."""
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_path))

    # Re-import fresh module
    for mod in ("database",):
        sys.modules.pop(mod, None)

    import database as bb_database  # type: ignore

    # Apply migrations twice - should not raise
    bb_database.init_db()
    bb_database.init_db()  # Second run should be idempotent

    # Verify tables still exist after second run
    conn = sqlite3.connect(str(db_path))
    tables = {
        r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        )
    }
    conn.close()
    assert "transcript_words" in tables
