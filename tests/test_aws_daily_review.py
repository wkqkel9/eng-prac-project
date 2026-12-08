import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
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
            self.queue.submit("2026-12-07", [7], "admin")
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

    def test_uses_exactly_seven_articles_with_plain_text_descriptions(self):
        self.assertEqual(len(self.articles), 7)
        self.assertEqual(self.articles[0]["summary"], "About AWS & cloud 0.")
        with self.assertRaises(ValueError):
            parse_feed(feed(6))
        for count in (6, 8):
            with self.assertRaises(ValueError):
                self.queue.create("2026-12-07", "12", parse_feed(feed(count), count=count))

    def test_legacy_three_article_batch_can_still_be_submitted(self):
        day = "2026-12-06"
        with patch("aws_daily_review.ARTICLE_COUNT", 3):
            legacy = parse_feed(feed(3))
            self.queue.create(day, "12", legacy)
        queue = ReviewQueue(self.path)
        self.assertEqual(len(queue.overview(day)["batch"]["articles"]), 3)
        queue.submit(day, [2], "admin", revision="12")
        queue.complete(day, "12")
        self.assertEqual(queue.published(day), [legacy[2]])

    def test_discord_batch_stays_pending_until_an_explicit_publish(self):
        day, channel = "2026-12-07", "123"
        self.assertFalse(self.queue.create(day, "12", self.articles, discord_channel=channel)["wait"])
        self.assertIsNone(self.queue.next_discord_notice())
        with self.assertRaises(ValueError):
            self.queue.submit(day, [0], "admin", revision="12")
        queue = ReviewQueue(self.path)
        self.assertIsNone(queue.published(day))
        self.assertTrue(queue.overview(day)["pending"])
        with self.assertRaises(ValueError):
            queue.publish_discord("12", 0, "456")
        queue.publish_discord("12", 0, channel)
        self.assertEqual(queue.published(day), self.articles)
        with self.assertRaises(ValueError):
            queue.publish_discord("12", 0, channel)
        self.assertFalse(queue.overview(day)["pending"])

    def test_discord_declines_empty_duplicate_or_out_of_range_selection(self):
        day, channel = "2026-12-07", "123"
        self.queue.create(day, "12", self.articles, discord_channel=channel)
        for indexes in ([], [1, 1], [len(self.articles)]):
            with self.subTest(indexes=indexes), self.assertRaises(ValueError):
                self.queue.publish_discord("12", 0, channel, indexes)
        self.assertIsNone(self.queue.published(day))
        self.assertEqual(self.queue.discord_deliveries(channel)[0]["revision"], 0)

    def test_unanswered_discord_list_never_auto_publishes_even_next_day(self):
        channel = "123"
        self.queue.create("2026-12-07", "12", self.articles, discord_channel=channel)
        next_day_articles = parse_feed(feed(10), avoid={article["url"] for article in self.articles})
        self.queue.create("2026-12-08", "13", next_day_articles, discord_channel=channel)
        queue = ReviewQueue(self.path)
        self.assertIsNone(queue.published("2026-12-07"))
        self.assertIsNone(queue.published("2026-12-08"))
        self.assertIsNone(queue.overview("2026-12-08")["latest"])
        self.assertEqual([entry["day"] for entry in queue.overview("2026-12-08")["pending"]],
                         ["2026-12-07", "2026-12-08"])

    def test_partial_and_full_refresh_avoid_all_previously_displayed_articles(self):
        day, channel = "2026-12-07", "123"
        self.queue.create(day, "12", self.articles, discord_channel=channel)
        seen, count = self.queue.discord_refresh_context("12", 0, channel)
        self.assertEqual(count, 7)
        replacements = parse_feed(feed(16), exclude=seen, count=2)
        with self.assertRaises(ValueError):
            self.queue.replace_discord("12", 0, "456", [1, 6], replacements)
        self.queue.replace_discord("12", 0, channel, [1, 6], replacements)
        with self.assertRaises(ValueError):
            self.queue.replace_discord("12", 0, channel, [1, 6], replacements)
        partial = self.queue.current(day)["articles"]
        self.assertEqual(partial, [self.articles[0], replacements[0], *self.articles[2:6], replacements[1]])
        seen, count = self.queue.discord_refresh_context("12", 1, channel)
        with self.assertRaises(ValueError):
            parse_feed(feed(15), exclude=seen)
        full = parse_feed(feed(16), exclude=seen)
        with ThreadPoolExecutor(max_workers=2) as workers:
            requests = [workers.submit(self.queue.replace_discord, "12", 1, channel, range(count), full)
                        for _ in range(2)]
        self.assertEqual(sum(result.exception() is None for result in requests), 1)
        self.assertEqual(self.queue.current(day)["articles"], full)
        self.assertIsNone(self.queue.published(day))
        with self.assertRaises(ValueError):
            self.queue.publish_discord("12", 1, channel)
        self.queue.publish_discord("12", 2, channel)
        self.assertEqual(ReviewQueue(self.path).published(day), full)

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
