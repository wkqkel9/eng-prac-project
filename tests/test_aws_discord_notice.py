import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from aws_daily_review import ReviewQueue, parse_feed
from test_aws_daily_review import feed


class DiscordNoticeTests(unittest.TestCase):
    def test_notice_tracks_each_unsubmitted_revision_without_approving_it(self):
        with TemporaryDirectory() as directory:
            db_path = Path(directory) / "reviews.sqlite"
            articles = parse_feed(feed(5))
            queue = ReviewQueue(db_path)
            self.assertIsNone(queue.next_discord_notice())
            queue.create("2026-12-06", "12", articles)
            queue.create("2026-12-07", "13", articles)
            notice = {"day": "2026-12-06", "revision": "12", "count": 3}
            self.assertEqual(queue.next_discord_notice(), notice)
            self.assertEqual(queue.next_discord_notice(), notice)
            queue.mark_discord_notified("12")
            queue.mark_discord_notified("12")
            queue = ReviewQueue(db_path)
            self.assertIsNone(queue.current("2026-12-06")["selected"])
            self.assertIsNone(queue.published("2026-12-06"))
            self.assertEqual(queue.next_discord_notice()["revision"], "13")
            queue.submit("2026-12-07", [], "admin", revision="13")
            self.assertIsNone(queue.next_discord_notice())
            queue.create("2026-12-06", "14", articles, replace="12")
            self.assertEqual(queue.next_discord_notice()["revision"], "14")


if __name__ == "__main__":
    unittest.main()
