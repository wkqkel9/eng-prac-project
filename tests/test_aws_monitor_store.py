import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from aws_monitor_store import Inbox
from aws_reading_watch import observe_sources


class InboxTests(unittest.TestCase):
    source = {
        "title": "EC2",
        "url": "https://docs.aws.amazon.com/example",
        "excerpt": "Original text.",
    }

    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.inbox = Inbox(Path(directory.name) / "inbox.db")

    def scan(self, body, checked_at):
        def fetch(url):
            if body is None:
                raise HTTPError(url, 404, "Not Found", {}, None)
            return f"<main>{body}</main>"

        return self.inbox.record(observe_sources([self.source], fetch), checked_at)

    def test_creates_one_card_per_new_problem_and_closes_with_a_note(self):
        self.assertEqual(self.scan("Original text.", 100)["new_cards"], 0)
        self.assertEqual(self.scan("Changed text.", 220)["new_cards"], 1)
        self.assertEqual(self.scan("Changed text.", 340)["new_cards"], 0)
        self.assertEqual(self.scan(None, 460)["new_cards"], 1)
        self.assertEqual(self.scan(None, 580)["new_cards"], 0)
        self.assertEqual(self.scan("Changed text.", 700)["new_cards"], 0)
        self.assertEqual(self.scan(None, 820)["new_cards"], 1)
        status = self.inbox.status(900)
        self.assertEqual(status["state"], "current")
        self.assertEqual(status["count"], 1)
        self.assertEqual(status["errors"], 1)
        self.assertEqual(len(status["cards"]), 3)
        card_id = status["cards"][0]["id"]
        self.assertTrue(self.inbox.close(card_id, "링크를 확인했습니다."))
        self.assertFalse(self.inbox.close(card_id, "중복 조치"))
        closed = next(card for card in self.inbox.status(900)["cards"] if card["id"] == card_id)
        self.assertEqual(closed["note"], "링크를 확인했습니다.")

    def test_ignores_stale_or_retried_checks(self):
        self.assertEqual(self.scan("Different excerpt.", 200)["new_cards"], 1)
        self.assertEqual(self.scan("Different excerpt.", 200)["new_cards"], 0)
        self.assertEqual(self.scan("Older content.", 100)["new_cards"], 0)
        self.assertEqual(len(self.inbox.status(200)["cards"]), 1)

    def test_allows_a_daily_check_and_a_one_hour_grace_period(self):
        self.scan("Original text.", 200)
        self.assertEqual(self.inbox.status(200 + 24 * 60 * 60)["state"], "current")
        self.assertEqual(self.inbox.status(200 + 25 * 60 * 60)["state"], "current")
        self.assertEqual(self.inbox.status(201 + 25 * 60 * 60)["state"], "stale")
