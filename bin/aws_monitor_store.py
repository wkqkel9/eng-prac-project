"""SQLite inbox for AWS document checks. The learning database is independent."""

import json
import sqlite3
from contextlib import closing
from datetime import timedelta

from aws_reading_watch import observation_issue

STALE_AFTER_SECONDS = timedelta(days=1, hours=1).total_seconds()


class Inbox:
    def __init__(self, path):
        self.path = path
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS checks (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    checked_at REAL NOT NULL,
                    count INTEGER NOT NULL,
                    errors INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sources (
                    url TEXT PRIMARY KEY,
                    excerpt TEXT,
                    body TEXT,
                    error TEXT
                );
                CREATE TABLE IF NOT EXISTS cards (
                    id INTEGER PRIMARY KEY,
                    checked_at REAL NOT NULL,
                    issues TEXT NOT NULL,
                    note TEXT
                );
            """)

    def connect(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        return db

    def record(self, observations, checked_at):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            last = db.execute("SELECT checked_at FROM checks WHERE id = 1").fetchone()
            if last and checked_at <= last["checked_at"]:
                return {"new_cards": 0, "ignored": True}

            issues = []
            for observation in observations:
                previous = db.execute(
                    "SELECT excerpt, body, error FROM sources WHERE url = ?", (observation.url,)
                ).fetchone()
                baseline = previous if previous and previous["body"] else None
                issue = observation_issue(observation, baseline)
                if issue and (not observation.error_code or not previous
                              or previous["error"] != observation.error_code):
                    issues.append({"title": observation.title, "url": observation.url, "detail": issue})

                db.execute("""
                    INSERT INTO sources (url, excerpt, body, error) VALUES (?, ?, ?, ?)
                    ON CONFLICT (url) DO UPDATE SET
                        excerpt = COALESCE(excluded.excerpt, sources.excerpt),
                        body = COALESCE(excluded.body, sources.body),
                        error = excluded.error
                """, (observation.url, observation.excerpt_hash if observation.body_hash else None,
                      observation.body_hash, observation.error_code))

            if issues:
                db.execute("INSERT INTO cards (checked_at, issues) VALUES (?, ?)",
                           (checked_at, json.dumps(issues, ensure_ascii=False)))
            errors = sum(observation.error_code is not None for observation in observations)
            db.execute("INSERT OR REPLACE INTO checks VALUES (1, ?, ?, ?)",
                       (checked_at, len(observations), errors))

        return {"new_cards": int(bool(issues)), "checked": len(observations), "errors": errors}

    def status(self, now):
        with closing(self.connect()) as db:
            last = db.execute("SELECT checked_at, count, errors FROM checks WHERE id = 1").fetchone()
            cards = db.execute("""
                SELECT * FROM cards ORDER BY (note IS NULL) DESC, id DESC LIMIT 50
            """).fetchall()
        if last:
            state = "stale" if now - last["checked_at"] > STALE_AFTER_SECONDS else "current"
            summary = dict(last)
        else:
            state, summary = "waiting", {"checked_at": None, "count": 0, "errors": 0}
        return {
            **summary,
            "state": state,
            "cards": [{**dict(card), "issues": json.loads(card["issues"])} for card in cards],
        }

    def close(self, card_id, note):
        note = note.strip()
        if not 1 <= len(note) <= 200:
            raise ValueError("조치 내용은 1~200자로 입력해 주세요.")
        with closing(self.connect()) as db, db:
            result = db.execute("UPDATE cards SET note = ? WHERE id = ? AND note IS NULL",
                                (note, card_id))
            return result.rowcount == 1
