"""Guest practice policy and atomic SQLite usage tracking."""

from contextlib import contextmanager
import sqlite3

TRIAL_LIMITS = {"writing": 10, "interview": 10, "aws-reading": 10}
# Each route names its feature and whether a successful response spends a use.
TRIAL_ROUTES = {
    "/api/generate_question": ("writing", False),
    "/api/assess": ("writing", True),
    "/api/practice/interview/start": ("interview", False),
    "/api/practice/interview/answer": ("interview", True),
    "/api/practice/translation": ("aws-reading", True),
}


class TrialExhausted(Exception):
    pass


class TrialPending(Exception):
    pass


class TrialQuota:
    def __init__(self, path):
        self.path = path

    @contextmanager
    def transaction(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path)
        try:
            with connection:
                connection.execute("""
                    CREATE TABLE IF NOT EXISTS practice_trial (
                        guest TEXT NOT NULL,
                        feature TEXT NOT NULL,
                        request_key TEXT NOT NULL,
                        completed INTEGER NOT NULL,
                        created_at INTEGER NOT NULL DEFAULT (unixepoch()),
                        PRIMARY KEY (guest, feature, request_key)
                    )
                """)
                connection.execute("BEGIN IMMEDIATE")
                yield connection
        finally:
            connection.close()

    @staticmethod
    def _used(connection, guest, feature, completed_only=False):
        return connection.execute(
            "SELECT COUNT(*) FROM practice_trial WHERE guest = ? AND feature = ? AND completed >= ?",
            (guest, feature, int(completed_only)),
        ).fetchone()[0]

    def status(self, guest, feature):
        with self.transaction() as connection:
            return {"used": self._used(connection, guest, feature, completed_only=True), "limit": TRIAL_LIMITS[feature]}

    def migrate_writing(self, guest, count):
        with self.transaction() as connection:
            used = self._used(connection, guest, "writing")
            connection.executemany(
                "INSERT OR IGNORE INTO practice_trial (guest, feature, request_key, completed) VALUES (?, 'writing', ?, 1)",
                [(guest, f"legacy-{index}") for index in range(used, min(count, TRIAL_LIMITS["writing"]))],
            )

    def reserve(self, guest, feature, key):
        with self.transaction() as connection:
            connection.execute(
                """DELETE FROM practice_trial WHERE guest = ? AND feature = ?
                    AND completed = 0 AND created_at < unixepoch() - 600""",
                (guest, feature),
            )
            if key is not None:
                existing = connection.execute(
                    "SELECT completed FROM practice_trial WHERE guest = ? AND feature = ? AND request_key = ?",
                    (guest, feature, key),
                ).fetchone()
                if existing:
                    if existing[0]:
                        return False
                    raise TrialPending
            if self._used(connection, guest, feature) >= TRIAL_LIMITS[feature]:
                if self._used(connection, guest, feature, completed_only=True) < TRIAL_LIMITS[feature]:
                    raise TrialPending
                raise TrialExhausted
            if key is None:
                return False
            connection.execute(
                "INSERT INTO practice_trial (guest, feature, request_key, completed) VALUES (?, ?, ?, 0)",
                (guest, feature, key),
            )
            return True

    def finish(self, guest, feature, key, *, success):
        with self.transaction() as connection:
            if success:
                connection.execute(
                    "UPDATE practice_trial SET completed = 1 WHERE guest = ? AND feature = ? AND request_key = ?",
                    (guest, feature, key),
                )
            else:
                connection.execute(
                    "DELETE FROM practice_trial WHERE guest = ? AND feature = ? AND request_key = ?",
                    (guest, feature, key),
                )
