"""SQLite persistence for the learner's knowledge map.

Concepts are the nodes (state "seen", or "ghost" for prerequisites that were
mentioned but never actually taught). Saves are approved explanations; each
save links to the concepts it taught. Edges connect concepts:
  {source, target, "prerequisite-of"} — source is a prerequisite of target
  {source, target, "related-to"}      — undirected association
"""

import os
import sqlite3
from datetime import datetime, timezone

DB_PATH = os.getenv("TUTOR_DB", os.path.join(os.path.dirname(__file__), "tutor.db"))

_SCHEMA = """
CREATE TABLE IF NOT EXISTS concepts (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  summary    TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'seen',   -- 'seen' | 'ghost'
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS edges (
  source_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  relation  TEXT NOT NULL,                   -- 'prerequisite-of' | 'related-to'
  PRIMARY KEY (source_id, target_id, relation)
);
CREATE TABLE IF NOT EXISTS saves (
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL DEFAULT '',
  selection   TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS save_concepts (
  save_id    INTEGER NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
  concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  PRIMARY KEY (save_id, concept_id)
);
"""


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.executescript(_SCHEMA)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def existing_concept_names() -> list[str]:
    with _connect() as conn:
        rows = conn.execute("SELECT name FROM concepts ORDER BY name").fetchall()
    return [row["name"] for row in rows]


def _upsert_concept(conn: sqlite3.Connection, name: str, summary: str, taught: bool) -> int:
    """Insert or refresh one concept; returns its id. A taught save promotes
    a ghost node to 'seen'; a merely-mentioned prerequisite never demotes."""
    now = _now()
    row = conn.execute("SELECT * FROM concepts WHERE name = ? COLLATE NOCASE", (name,)).fetchone()
    if row is None:
        cur = conn.execute(
            "INSERT INTO concepts (name, summary, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (name, summary, "seen" if taught else "ghost", now, now),
        )
        return cur.lastrowid

    new_state = "seen" if (taught or row["state"] == "seen") else row["state"]
    new_summary = summary or row["summary"]
    conn.execute(
        "UPDATE concepts SET summary = ?, state = ?, updated_at = ? WHERE id = ?",
        (new_summary, new_state, now, row["id"]),
    )
    return row["id"]


def save_approved(
    concepts: list[dict],  # {name, summary, taught}
    edges: list[dict],  # {source, target, relation}
    source: str,
    selection: str,
    explanation: str,
) -> dict:
    """Persist an approved proposal. Returns counts for the confirmation UI."""
    with _connect() as conn:
        ids: dict[str, int] = {}
        taught_ids: list[int] = []
        for concept in concepts:
            name = concept["name"].strip()
            if not name:
                continue
            cid = _upsert_concept(conn, name, concept.get("summary", "").strip(), concept.get("taught", True))
            ids[name.lower()] = cid
            if concept.get("taught", True):
                taught_ids.append(cid)

        # Edges may also reference concepts that were already on the map.
        for row in conn.execute("SELECT id, name FROM concepts").fetchall():
            ids.setdefault(row["name"].lower(), row["id"])

        edge_count = 0
        for edge in edges:
            src = ids.get(edge.get("source", "").strip().lower())
            dst = ids.get(edge.get("target", "").strip().lower())
            relation = edge.get("relation", "related-to")
            if src is None or dst is None or src == dst:
                continue
            if relation not in ("prerequisite-of", "related-to"):
                relation = "related-to"
            conn.execute(
                "INSERT OR IGNORE INTO edges (source_id, target_id, relation) VALUES (?, ?, ?)",
                (src, dst, relation),
            )
            edge_count += 1

        save_id = None
        if taught_ids and explanation.strip():
            cur = conn.execute(
                "INSERT INTO saves (source, selection, explanation, created_at) VALUES (?, ?, ?, ?)",
                (source, selection, explanation, _now()),
            )
            save_id = cur.lastrowid
            for cid in taught_ids:
                conn.execute(
                    "INSERT OR IGNORE INTO save_concepts (save_id, concept_id) VALUES (?, ?)",
                    (save_id, cid),
                )

    named = sum(1 for c in concepts if c["name"].strip())
    return {"concepts": named, "edges": edge_count, "save_id": save_id}


def graph_data() -> dict:
    """Everything the map page needs: nodes with save counts, plus edges."""
    with _connect() as conn:
        concepts = conn.execute(
            """SELECT c.id, c.name, c.summary, c.state, c.updated_at,
                      COUNT(sc.save_id) AS saves
               FROM concepts c LEFT JOIN save_concepts sc ON sc.concept_id = c.id
               GROUP BY c.id ORDER BY c.name"""
        ).fetchall()
        edges = conn.execute("SELECT source_id, target_id, relation FROM edges").fetchall()
    return {
        "concepts": [dict(row) for row in concepts],
        "edges": [
            {"source": row["source_id"], "target": row["target_id"], "relation": row["relation"]}
            for row in edges
        ],
    }


def concept_detail(concept_id: int) -> dict | None:
    with _connect() as conn:
        concept = conn.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,)).fetchone()
        if concept is None:
            return None
        saves = conn.execute(
            """SELECT s.id, s.source, s.selection, s.explanation, s.created_at
               FROM saves s JOIN save_concepts sc ON sc.save_id = s.id
               WHERE sc.concept_id = ? ORDER BY s.created_at DESC""",
            (concept_id,),
        ).fetchall()
    return {"concept": dict(concept), "saves": [dict(row) for row in saves]}


def delete_concept(concept_id: int) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM concepts WHERE id = ?", (concept_id,))
        # Clean up saves that no longer teach any concept.
        conn.execute(
            "DELETE FROM saves WHERE id NOT IN (SELECT DISTINCT save_id FROM save_concepts)"
        )
    return cur.rowcount > 0
