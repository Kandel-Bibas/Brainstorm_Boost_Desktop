"""Adapter module — thin shim that exposes the Brainstorm Boost `database` API
on top of Meetily's existing SQLite DB file.

Our Python pipeline code (`hybrid_pipeline`, `chat_session`, `knowledge_graph`,
`meeting_memory`, `routes/*`) was written against a `database` module with a
specific set of helper functions. Meetily's backend stores meetings in the same
SQLite file via `db.DatabaseManager`. Rather than rewriting every import, we
point this module at Meetily's DB path and:

  1. Extend Meetily's `meetings` table with our JSON columns on startup
     (`deep_analysis_json`, `speakers_json`, `speaker_mapping_json`,
     `analysis_status`, plus the legacy columns our pipeline writes to:
     `raw_transcript`, `utterances_json`, `ai_output_json`,
     `verified_output_json`, `status`).
  2. Create our new tables (`graph_nodes`, `graph_edges`, `chat_sessions`,
     `chat_messages`, `action_items`, `exports`, `speaker_profiles`).
  3. Re-export the helper functions our pipeline expects.

Meetily's Rust/Tauri side reads/writes its own columns; we read/write the
extended ones. No conflicts.
"""
from __future__ import annotations

import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path


def _resolve_db_path() -> Path:
    """Resolve the shared SQLite path used by Tauri's Rust DatabaseManager.

    Tauri writes to `app_data_dir/meeting_minutes.sqlite`, which on macOS is
    `~/Library/Application Support/com.meetily.ai/meeting_minutes.sqlite`.
    Our Python backend must read from and write to the SAME file so that
    meetings created in the Tauri UI are visible to the deep-analysis and
    speaker-mapping endpoints.
    """
    env_path = os.getenv("DATABASE_PATH")
    if env_path:
        return Path(env_path).expanduser().resolve()
    return (
        Path.home()
        / "Library"
        / "Application Support"
        / "com.meetily.ai"
        / "meeting_minutes.sqlite"
    )


DB_PATH = _resolve_db_path()


def get_connection() -> sqlite3.Connection:
    # Ensure the parent directory exists. Tauri normally creates this, but
    # the Python backend may start first on a fresh install.
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


# --------------------------------------------------------------------------- #
# Schema extensions
# --------------------------------------------------------------------------- #

_MEETING_EXTENSION_COLUMNS = [
    # From the design spec
    ("deep_analysis_json", "TEXT"),
    ("speakers_json", "TEXT"),
    ("speaker_mapping_json", "TEXT"),
    ("analysis_status", "TEXT DEFAULT 'pending'"),
    # Columns our pipeline originally wrote to (kept for backward-compat).
    # Meetily ignores them; our code uses them for intermediate state.
    ("raw_transcript", "TEXT"),
    ("utterances_json", "TEXT"),
    ("ai_output_json", "TEXT"),
    ("verified_output_json", "TEXT"),
    ("status", "TEXT"),
    # WhisperX improvements
    ("template_id", "TEXT DEFAULT 'standard_meeting'"),
]


def init_db():
    """Apply our schema extensions on top of Meetily's DB.

    Safe to call repeatedly — every statement is guarded by IF NOT EXISTS
    or a try/except around ALTER TABLE (SQLite lacks `IF NOT EXISTS` for
    ADD COLUMN).
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        # Ensure the meetings table exists (in case our routes run before
        # Meetily's DatabaseManager has initialized). Meetily's schema is
        # the source of truth for the other columns.
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS meetings (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                folder_path TEXT
            )
            """
        )

        # Extend the meetings table with our columns.
        for col, col_type in _MEETING_EXTENSION_COLUMNS:
            try:
                cursor.execute(f"ALTER TABLE meetings ADD COLUMN {col} {col_type}")
            except sqlite3.OperationalError:
                pass  # Column already exists

        # New tables specific to our pipeline.
        cursor.executescript(
            """
            CREATE TABLE IF NOT EXISTS exports (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                filename TEXT NOT NULL,
                format TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (meeting_id) REFERENCES meetings(id)
            );
            CREATE TABLE IF NOT EXISTS action_items (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                task TEXT NOT NULL,
                owner TEXT,
                deadline TEXT,
                status TEXT NOT NULL DEFAULT 'open',
                confidence TEXT,
                source_quote TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (meeting_id) REFERENCES meetings(id)
            );
            CREATE TABLE IF NOT EXISTS speaker_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                topics_json TEXT,
                meeting_count INTEGER DEFAULT 0,
                last_seen TEXT,
                expertise_summary TEXT
            );
            CREATE TABLE IF NOT EXISTS chat_sessions (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS chat_messages (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                sources_json TEXT,
                context_meeting_id TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES chat_sessions(id)
            );
            CREATE TABLE IF NOT EXISTS graph_nodes (
                id TEXT PRIMARY KEY,
                meeting_id TEXT,
                node_type TEXT NOT NULL,
                content TEXT NOT NULL,
                properties_json TEXT,
                source_start INTEGER,
                source_end INTEGER,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_graph_nodes_meeting ON graph_nodes(meeting_id);
            CREATE INDEX IF NOT EXISTS idx_graph_nodes_type ON graph_nodes(node_type);
            CREATE INDEX IF NOT EXISTS idx_graph_nodes_meeting_type ON graph_nodes(meeting_id, node_type);
            CREATE TABLE IF NOT EXISTS graph_edges (
                id TEXT PRIMARY KEY,
                source_node_id TEXT NOT NULL,
                target_node_id TEXT NOT NULL,
                edge_type TEXT NOT NULL,
                meeting_id TEXT,
                weight REAL DEFAULT 1.0,
                properties_json TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_graph_edges_source ON graph_edges(source_node_id);
            CREATE INDEX IF NOT EXISTS idx_graph_edges_target ON graph_edges(target_node_id);
            CREATE INDEX IF NOT EXISTS idx_graph_edges_meeting ON graph_edges(meeting_id);
            CREATE TABLE IF NOT EXISTS transcript_words (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                segment_id INTEGER NOT NULL,
                meeting_id TEXT NOT NULL,
                word TEXT NOT NULL,
                start_ms INTEGER NOT NULL,
                end_ms INTEGER NOT NULL,
                FOREIGN KEY (segment_id) REFERENCES transcripts(id) ON DELETE CASCADE,
                FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_transcript_words_segment ON transcript_words(segment_id);
            """
        )
        conn.commit()


# --------------------------------------------------------------------------- #
# Meetings helpers (adapter — reads/writes our extended columns)
# --------------------------------------------------------------------------- #

def create_meeting(title: str, raw_transcript: str, utterances: list[dict]) -> str:
    meeting_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO meetings
                (id, title, created_at, updated_at, raw_transcript, utterances_json, status, analysis_status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                meeting_id, title, now, now, raw_transcript,
                json.dumps(utterances), "uploaded", "pending",
            ),
        )
    return meeting_id


def get_meeting(meeting_id: str):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM meetings WHERE id = ?", (meeting_id,)).fetchone()
    if row is None:
        return None
    result = dict(row)
    for field in ("utterances_json", "ai_output_json", "verified_output_json",
                  "deep_analysis_json", "speakers_json", "speaker_mapping_json"):
        if result.get(field) is not None:
            try:
                result[field] = json.loads(result[field])
            except (TypeError, json.JSONDecodeError):
                pass
    return result


def list_meetings() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, title, created_at, status FROM meetings ORDER BY created_at DESC"
        ).fetchall()
    return [dict(r) for r in rows]


def update_ai_output(meeting_id: str, ai_output: dict):
    with get_connection() as conn:
        conn.execute(
            "UPDATE meetings SET ai_output_json = ?, deep_analysis_json = ?, status = ?, analysis_status = ? WHERE id = ?",
            (json.dumps(ai_output), json.dumps(ai_output), "analyzed", "complete", meeting_id),
        )


def update_meeting_title(meeting_id: str, title: str):
    with get_connection() as conn:
        conn.execute("UPDATE meetings SET title = ? WHERE id = ?", (title, meeting_id))


def update_raw_transcript(meeting_id: str, transcript: str):
    with get_connection() as conn:
        conn.execute("UPDATE meetings SET raw_transcript = ? WHERE id = ?", (transcript, meeting_id))


def update_verified_output(meeting_id: str, verified_output: dict):
    with get_connection() as conn:
        conn.execute(
            "UPDATE meetings SET verified_output_json = ?, status = ? WHERE id = ?",
            (json.dumps(verified_output), "approved", meeting_id),
        )


def update_analysis_status(meeting_id: str, status: str):
    """Set the `analysis_status` column: pending|running|complete|failed."""
    with get_connection() as conn:
        conn.execute(
            "UPDATE meetings SET analysis_status = ? WHERE id = ?",
            (status, meeting_id),
        )


def update_speakers(meeting_id: str, speakers: dict | list):
    with get_connection() as conn:
        conn.execute(
            "UPDATE meetings SET speakers_json = ? WHERE id = ?",
            (json.dumps(speakers), meeting_id),
        )


def update_speaker_mapping(meeting_id: str, mapping: dict):
    with get_connection() as conn:
        conn.execute(
            "UPDATE meetings SET speaker_mapping_json = ? WHERE id = ?",
            (json.dumps(mapping), meeting_id),
        )


def record_export(meeting_id: str, filename: str, fmt: str) -> str:
    export_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO exports (id, meeting_id, filename, format, created_at) VALUES (?, ?, ?, ?, ?)",
            (export_id, meeting_id, filename, fmt, now),
        )
    return export_id


# --------------------------------------------------------------------------- #
# action_items
# --------------------------------------------------------------------------- #

def create_action_item(
    meeting_id: str,
    task: str,
    owner: str | None = None,
    deadline: str | None = None,
    confidence: str | None = None,
    source_quote: str | None = None,
) -> str:
    item_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO action_items "
            "(id, meeting_id, task, owner, deadline, status, confidence, source_quote, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)",
            (item_id, meeting_id, task, owner, deadline, confidence, source_quote, now),
        )
    return item_id


def get_open_action_items(participant: str | None = None) -> list[dict]:
    query = (
        "SELECT a.*, m.title AS meeting_title "
        "FROM action_items a "
        "JOIN meetings m ON a.meeting_id = m.id "
        "WHERE a.status = 'open'"
    )
    params: list = []
    if participant is not None:
        query += " AND a.owner = ?"
        params.append(participant)
    query += " ORDER BY a.created_at DESC"
    with get_connection() as conn:
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


def update_action_item_status(item_id: str, status: str):
    with get_connection() as conn:
        conn.execute(
            "UPDATE action_items SET status = ? WHERE id = ?",
            (status, item_id),
        )


# --------------------------------------------------------------------------- #
# speaker_profiles
# --------------------------------------------------------------------------- #

def upsert_speaker_profile(
    name: str,
    topics: list[str] | None = None,
    meeting_count: int = 0,
    expertise_summary: str | None = None,
):
    now = datetime.now(timezone.utc).isoformat()
    topics_json = json.dumps(topics) if topics is not None else json.dumps([])
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT id, meeting_count, topics_json FROM speaker_profiles WHERE name = ?", (name,)
        ).fetchone()
        if existing is None:
            profile_id = str(uuid.uuid4())
            conn.execute(
                "INSERT INTO speaker_profiles "
                "(id, name, topics_json, meeting_count, last_seen, expertise_summary) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (profile_id, name, topics_json, meeting_count, now, expertise_summary),
            )
        else:
            existing_topics = json.loads(existing["topics_json"]) if existing["topics_json"] else []
            new_topics_raw = topics if topics is not None else []
            merged_topics = list(dict.fromkeys(existing_topics + new_topics_raw))
            new_count = existing["meeting_count"] + meeting_count
            conn.execute(
                "UPDATE speaker_profiles "
                "SET topics_json = ?, meeting_count = ?, last_seen = ?, expertise_summary = COALESCE(?, expertise_summary) "
                "WHERE name = ?",
                (json.dumps(merged_topics), new_count, now, expertise_summary, name),
            )


def get_speaker_profiles() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM speaker_profiles ORDER BY name").fetchall()
    result = []
    for row in rows:
        profile = dict(row)
        raw = profile.pop("topics_json", None)
        profile["topics"] = json.loads(raw) if raw else []
        result.append(profile)
    return result


def get_speaker_profile_by_name(name: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM speaker_profiles WHERE name = ?", (name,)
        ).fetchone()
    if row is None:
        return None
    profile = dict(row)
    raw = profile.pop("topics_json", None)
    profile["topics"] = json.loads(raw) if raw else []
    return profile


# --------------------------------------------------------------------------- #
# chat_sessions / chat_messages
# --------------------------------------------------------------------------- #

def create_chat_session() -> str:
    session_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO chat_sessions (id, created_at) VALUES (?, ?)",
            (session_id, now),
        )
    return session_id


def get_chat_session(session_id: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM chat_sessions WHERE id = ?", (session_id,)
        ).fetchone()
    if row is None:
        return None
    return dict(row)


def add_chat_message(
    session_id: str,
    role: str,
    content: str,
    sources: list | None = None,
    context_meeting_id: str | None = None,
) -> str:
    msg_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    sources_json = json.dumps(sources) if sources is not None else None
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO chat_messages "
            "(id, session_id, role, content, sources_json, context_meeting_id, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (msg_id, session_id, role, content, sources_json, context_meeting_id, now),
        )
    return msg_id


def get_chat_messages(session_id: str, limit: int | None = None) -> list[dict]:
    with get_connection() as conn:
        if limit is not None:
            rows = conn.execute(
                "SELECT * FROM ("
                "  SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?"
                ") ORDER BY created_at ASC",
                (session_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC",
                (session_id,),
            ).fetchall()

    result = []
    for row in rows:
        msg = dict(row)
        raw_sources = msg.pop("sources_json", None)
        msg["sources"] = json.loads(raw_sources) if raw_sources is not None else None
        result.append(msg)
    return result


# --------------------------------------------------------------------------- #
# graph_nodes / graph_edges
# --------------------------------------------------------------------------- #

def create_graph_node(
    node_id: str,
    meeting_id: str | None,
    node_type: str,
    content: str,
    properties: dict | None = None,
    source_start: int | None = None,
    source_end: int | None = None,
) -> str:
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO graph_nodes "
            "(id, meeting_id, node_type, content, properties_json, source_start, source_end, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                node_id, meeting_id, node_type, content,
                json.dumps(properties) if properties else None,
                source_start, source_end, now,
            ),
        )
    return node_id


def get_node(node_id: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM graph_nodes WHERE id = ?", (node_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d["properties"] = json.loads(d.pop("properties_json")) if d.get("properties_json") else {}
    return d


def create_graph_edge(
    source_node_id: str,
    target_node_id: str,
    edge_type: str,
    meeting_id: str | None = None,
    weight: float = 1.0,
    properties: dict | None = None,
) -> str:
    edge_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            "INSERT INTO graph_edges "
            "(id, source_node_id, target_node_id, edge_type, meeting_id, weight, properties_json, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                edge_id, source_node_id, target_node_id, edge_type, meeting_id, weight,
                json.dumps(properties) if properties else None, now,
            ),
        )
    return edge_id


def get_meeting_graph(meeting_id: str) -> dict:
    with get_connection() as conn:
        node_rows = conn.execute(
            "SELECT * FROM graph_nodes WHERE meeting_id = ?", (meeting_id,)
        ).fetchall()
        edge_rows = conn.execute(
            "SELECT * FROM graph_edges WHERE meeting_id = ?", (meeting_id,)
        ).fetchall()

        edge_node_ids: set[str] = set()
        for e in edge_rows:
            edge_node_ids.add(e["source_node_id"])
            edge_node_ids.add(e["target_node_id"])

        meeting_node_ids = {r["id"] for r in node_rows}
        missing_ids = edge_node_ids - meeting_node_ids
        extra_nodes = []
        for nid in missing_ids:
            row = conn.execute("SELECT * FROM graph_nodes WHERE id = ?", (nid,)).fetchone()
            if row:
                extra_nodes.append(row)

    def parse_node(row):
        d = dict(row)
        d["properties"] = json.loads(d.pop("properties_json")) if d.get("properties_json") else {}
        return d

    def parse_edge(row):
        d = dict(row)
        d["properties"] = json.loads(d.pop("properties_json")) if d.get("properties_json") else {}
        return d

    return {
        "nodes": [parse_node(r) for r in node_rows] + [parse_node(r) for r in extra_nodes],
        "edges": [parse_edge(r) for r in edge_rows],
    }


def find_nodes_by_content(query: str, node_type: str | None = None, limit: int = 20) -> list[dict]:
    with get_connection() as conn:
        sql = "SELECT * FROM graph_nodes WHERE content LIKE ?"
        params: list = [f"%{query}%"]
        if node_type:
            sql += " AND node_type = ?"
            params.append(node_type)
        sql += " LIMIT ?"
        params.append(limit)
        rows = conn.execute(sql, params).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        d["properties"] = json.loads(d.pop("properties_json")) if d.get("properties_json") else {}
        result.append(d)
    return result


def delete_meeting(meeting_id: str):
    with get_connection() as conn:
        conn.execute("DELETE FROM graph_edges WHERE meeting_id = ?", (meeting_id,))
        conn.execute("DELETE FROM graph_nodes WHERE meeting_id = ?", (meeting_id,))
        conn.execute("DELETE FROM action_items WHERE meeting_id = ?", (meeting_id,))
        conn.execute("DELETE FROM chat_messages WHERE context_meeting_id = ?", (meeting_id,))
        conn.execute("DELETE FROM exports WHERE meeting_id = ?", (meeting_id,))
        conn.execute("DELETE FROM meetings WHERE id = ?", (meeting_id,))


def delete_meeting_graph(meeting_id: str):
    with get_connection() as conn:
        conn.execute("DELETE FROM graph_edges WHERE meeting_id = ?", (meeting_id,))
        conn.execute("DELETE FROM graph_nodes WHERE meeting_id = ?", (meeting_id,))


# --------------------------------------------------------------------------- #
# transcript_words / audio backfill helpers
# --------------------------------------------------------------------------- #

def get_meeting_audio_path(meeting_id: str) -> str | None:
    """Look up the recorded audio file path for a meeting.

    Returns the folder_path from the meetings table, or None if not found.
    """
    with get_connection() as conn:
        row = conn.execute(
            "SELECT folder_path FROM meetings WHERE id = ?", (meeting_id,)
        ).fetchone()
    return row[0] if row else None


def save_transcript_words(meeting_id: str, words: list[dict]):
    """Persist word-level timestamps for a meeting.

    All words tied to sentinel segment_id=0; frontend matches by timestamp range.

    Args:
        meeting_id: The meeting ID to associate words with.
        words: List of dicts with keys 'word', 'start_ms', 'end_ms'.
    """
    with get_connection() as conn:
        conn.executemany(
            "INSERT INTO transcript_words (segment_id, meeting_id, word, start_ms, end_ms) "
            "VALUES (0, ?, ?, ?, ?)",
            [(meeting_id, w["word"], w["start_ms"], w["end_ms"]) for w in words],
        )
