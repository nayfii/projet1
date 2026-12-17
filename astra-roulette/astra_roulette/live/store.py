"""SQLite experiment log. Predictions are written (with wall-clock time) as they are made,
i.e. before the result of the spin is known; results are added afterwards."""
from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY, started_at REAL, source TEXT, kind TEXT, config TEXT);
CREATE TABLE IF NOT EXISTS spins(id INTEGER PRIMARY KEY, session_id INTEGER, started_t REAL, exit_t REAL, rest_t REAL,
    result_number INTEGER, result_written_at REAL, meta TEXT);
CREATE TABLE IF NOT EXISTS predictions(id INTEGER PRIMARY KEY, spin_id INTEGER, written_at REAL, content_t REAL,
    model TEXT, abstained INTEGER, top TEXT, probs TEXT, time_to_exit_s REAL, quality TEXT, latency_ms REAL, source TEXT);
CREATE TABLE IF NOT EXISTS astra_events(id INTEGER PRIMARY KEY, spin_id INTEGER, requested_at REAL, answered_at REAL,
    content_t REAL, kind TEXT, stale INTEGER, payload TEXT);
CREATE TABLE IF NOT EXISTS model_versions(id INTEGER PRIMARY KEY, created_at REAL, name TEXT, status TEXT, metrics TEXT, notes TEXT);
"""


class Store:
    def __init__(self, path: Path | str = ":memory:"):
        self.db = sqlite3.connect(str(path), check_same_thread=False)
        self.db.executescript(SCHEMA)

    def session(self, source: str, kind: str, config: dict | None = None) -> int:
        cur = self.db.execute("INSERT INTO sessions(started_at, source, kind, config) VALUES(?,?,?,?)",
                              (time.time(), source, kind, json.dumps(config or {})))
        self.db.commit()
        return cur.lastrowid

    def spin(self, session_id: int, started_t: float, meta: dict | None = None) -> int:
        cur = self.db.execute("INSERT INTO spins(session_id, started_t, meta) VALUES(?,?,?)",
                              (session_id, started_t, json.dumps(meta or {})))
        self.db.commit()
        return cur.lastrowid

    def prediction(self, spin_id: int, pred, latency_ms: float, source: str = "local") -> None:
        self.db.execute(
            "INSERT INTO predictions(spin_id, written_at, content_t, model, abstained, top, probs, time_to_exit_s, quality, latency_ms, source)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (spin_id, time.time(), pred.t, pred.model, int(pred.abstained), json.dumps(pred.top[:10]),
             json.dumps([round(p, 5) for p in pred.probs]), pred.time_to_exit_s, json.dumps(pred.quality), latency_ms, source))
        self.db.commit()

    def spin_event(self, spin_id: int, **fields) -> None:
        if "result_number" in fields:
            fields["result_written_at"] = time.time()
        sets = ", ".join(f"{k}=?" for k in fields)
        self.db.execute(f"UPDATE spins SET {sets} WHERE id=?", (*fields.values(), spin_id))
        self.db.commit()

    def astra_event(self, spin_id, requested_at, answered_at, content_t, kind, stale, payload) -> None:
        self.db.execute("INSERT INTO astra_events(spin_id, requested_at, answered_at, content_t, kind, stale, payload) VALUES(?,?,?,?,?,?,?)",
                        (spin_id, requested_at, answered_at, content_t, kind, int(stale), json.dumps(payload)))
        self.db.commit()

    def rows(self, sql: str, args=()) -> list[dict]:
        cur = self.db.execute(sql, args)
        cols = [c[0] for c in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]
