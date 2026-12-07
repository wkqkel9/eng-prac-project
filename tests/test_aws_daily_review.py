import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from aws_daily_review import ReviewQueue, parse_feed, daily_practice_article, signed_resume_path


def feed(count):
    entries = "".join(
        f"<item><title>AWS {i}</title><link>https://aws.amazon.com/blogs/aws/article-{i}/</link>"
        f"<description><![CDATA[<p>About AWS &amp; cloud {i}.</p>]]></description></item>"
        for i in range(count)
    )
    return f"<rss><channel>{entries}</channel></rss>".encode()


class ReviewQueueTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "reviews.sqlite3"
        self.queue = ReviewQueue(self.path)
        self.articles = parse_feed(feed(9))

    def test_pending_survives_restart_without_approval(self):
        self.assertTrue(self.queue.create("2026-12-07", "12", self.articles)["wait"])
        self.assertFalse(self.queue.create("2026-12-07", "13", self.articles)["wait"])
        self.queue.create("2026-12-08", "14", self.articles)
        queue = ReviewQueue(self.path)
        self.assertEqual([r["day"] for r in queue.overview()["pending"]], ["2026-12-07", "2026-12-08"])
        with self.assertRaises(ValueError):
            queue.complete("2026-12-07", "12")
        self.assertIsNone(queue.overview()["latest"])

    def test_only_explicit_selection_is_finalized_by_its_execution(self):
        self.queue.create("2026-12-07", "12", self.articles)
        with self.assertRaises(ValueError):
            self.queue.submit("2026-12-07", [3], "admin")
        self.assertEqual(self.queue.submit("2026-12-07", [2, 0], "admin")["selected"], [0, 2])
        self.assertEqual(self.queue.submit("2026-12-07", [0, 2], "admin")["execution"], "12")
        with self.assertRaises(ValueError):
            self.queue.submit("2026-12-07", [1], "admin")
        with self.assertRaises(ValueError):
            self.queue.complete("2026-12-07", "13")
        self.assertIsNone(self.queue.overview()["latest"])
        self.queue.complete("2026-12-07", "12")
        self.queue.complete("2026-12-07", "12")
        latest = self.queue.overview()["latest"]
        self.assertEqual(latest["selected"], [0, 2])
        self.assertFalse(self.queue.overview()["pending"])

    def test_empty_selection_is_valid_only_when_submitted(self):
        self.queue.create("2026-12-07", "12", self.articles)
        self.queue.submit("2026-12-07", [], "admin")
        self.queue.complete("2026-12-07", "12")
        self.assertEqual(self.queue.overview()["latest"]["selected"], [])

    def test_uses_exactly_three_articles_with_plain_text_descriptions(self):
        self.assertEqual(len(self.articles), 3)
        self.assertEqual(self.articles[0]["summary"], "About AWS & cloud 0.")
        with self.assertRaises(ValueError):
            parse_feed(feed(2))

    def test_legacy_seven_article_batch_can_still_be_submitted(self):
        day = "2026-12-06"
        with patch("aws_daily_review.ARTICLE_COUNT", 7):
            legacy = parse_feed(feed(7))
            self.queue.create(day, "12", legacy)
        queue = ReviewQueue(self.path)
        self.assertEqual(len(queue.overview(day)["batch"]["articles"]), 7)
        queue.submit(day, [6], "admin", revision="12")
        queue.complete(day, "12")
        self.assertEqual(queue.published(day), [legacy[6]])

    def test_recollect_replaces_candidates_and_keeps_previous_publication(self):
        day = "2026-12-07"
        self.queue.create(day, "12", self.articles)
        self.queue.submit(day, [0, 2], "admin", revision="12")
        self.queue.complete(day, "12")
        replacement = parse_feed(feed(9), avoid={a["url"] for a in self.articles})
        self.assertNotEqual(replacement, self.articles)
        self.assertTrue(self.queue.create(day, "13", replacement, replace="12")["wait"])
        self.assertTrue(self.queue.create(day, "13", replacement, replace="12")["wait"])
        self.assertFalse(self.queue.create(day, "14", replacement, replace="12")["wait"])
        self.assertEqual(self.queue.published(day), [self.articles[0], self.articles[2]])
        with self.assertRaises(ValueError):
            self.queue.submit(day, [1], "admin", revision="12")
        self.queue.submit(day, [1], "admin", revision="13")
        self.queue.complete(day, "13")
        self.assertEqual(self.queue.published(day), [replacement[1]])

    def test_recollect_before_approval_closes_old_wait_without_publishing(self):
        day = "2026-12-07"
        self.queue.create(day, "12", self.articles)
        result = self.queue.create(day, "13", self.articles, replace="12")
        self.assertEqual(result["superseded"], "12")
        self.queue.complete(day, "12")
        self.assertIsNone(self.queue.published(day))
        self.assertEqual(self.queue.overview(day)["batch"]["execution"], "13")

    def test_rss_summary_is_optional_and_cannot_inject_markup(self):
        article = daily_practice_article(self.articles[0])
        self.assertEqual(article["excerpt"], "About AWS & cloud 0.")
        self.assertEqual(article["id"], daily_practice_article(self.articles[0])["id"])
        self.assertIsNone(daily_practice_article({**self.articles[0], "url": "javascript:void(0)"}))

    def test_signed_resume_path_is_private_and_bound_to_execution(self):
        day = "2026-12-07"
        token = "a" * 64
        path = signed_resume_path("12", f"http://localhost:5678/webhook-waiting/12?signature={token}")
        self.queue.create(day, "12", self.articles, resume_path=path)
        self.assertNotIn("resume_path", self.queue.overview(day)["batch"])
        with self.assertRaises(ValueError):
            signed_resume_path("13", f"http://localhost:5678/webhook-waiting/12?signature={token}")
        with self.assertRaises(ValueError):
            signed_resume_path("12", "http://localhost:5678/webhook-waiting/12")
        decision = self.queue.submit(day, [0], "admin", revision="12")
        self.assertEqual(decision["resume_path"], path)
        self.assertEqual(self.queue.waiting_for_completion(), [("12", path)])
