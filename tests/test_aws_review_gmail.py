import base64
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from aws_daily_review import ReviewQueue
from aws_review_gmail import GmailReviews


class GmailReviewTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.queue = ReviewQueue(Path(directory.name) / "reviews.sqlite3")
        self.mail = GmailReviews(self.queue)
        self.day, self.address = "2026-12-07", "reviewer@example.com"
        self.articles = [
            {"title": f"AWS {i}", "summary": "AWS", "url": f"https://aws.amazon.com/blogs/aws/article-{i}/"}
            for i in range(1, 4)
        ]
        self.queue.create(self.day, "12", self.articles)
        self.mail.record_sent(self.address, "12", "thread-12", "message-12")

    def reply(self, text, *, sender=None, labels=None, message_id="reply-12"):
        return {
            "id": message_id, "sender": sender or self.address,
            "labels": ["SENT"] if labels is None else labels,
            "body": base64.urlsafe_b64encode(text.encode()).decode().rstrip("="),
        }

    def check(self, *messages, thread="thread-12"):
        origin = self.reply("AWS 검토 요청", message_id="message-12")
        return self.mail.check_replies(self.address, "12", thread, [origin, *messages])

    def test_polling_or_quoted_examples_do_not_submit(self):
        self.assertEqual(self.mail.next_job(self.address)["thread"], "thread-12")
        self.assertIsNone(self.check())
        self.assertIsNone(self.check(self.reply("> 선정 1, 3")))
        self.assertIsNone(self.check(self.reply("선정 1, 4")))
        self.assertIsNone(self.queue.current(self.day)["selected"])

    def test_only_a_sent_reply_from_the_same_account_and_thread_counts(self):
        self.assertIsNone(self.check(self.reply("선정 1, 3", sender="someone@example.com")))
        self.assertIsNone(self.check(self.reply("선정 1, 3", labels=["INBOX"])))
        self.assertIsNone(self.check(self.reply("선정 1, 3", labels=["DRAFT", "SENT"])))
        self.assertIsNone(self.check(self.reply("선정 1, 3"), thread="other-thread"))
        reply = self.reply("선정 1, 3\n\n> " + ("기존 메시지" * 500))
        reply["body"] = reply["body"][:4096]
        submitted = self.check(reply)
        self.assertEqual(submitted["selected"], [0, 2])
        self.assertIsNone(self.check(self.reply("선정 없음")))
        self.queue.complete(self.day, "12")
        self.assertEqual(self.queue.published(self.day), [self.articles[0], self.articles[2]])

    def test_empty_is_explicit_and_existing_replaced_thread_cannot_submit(self):
        self.queue.create(self.day, "13", self.articles, replace="12")
        self.assertIsNone(self.check(self.reply("선정 없음")))
        job = GmailReviews(self.queue).next_job(self.address)
        self.assertEqual(job["revision"], "13")
        self.assertIn("3. AWS 3", job["body"])
        self.mail.record_sent(self.address, "13", "thread-13", "message-13")
        empty = self.mail.check_replies(self.address, "13", "thread-13", [
            self.reply("AWS 검토 요청", message_id="message-13"), self.reply("선정 없음"),
        ])
        self.assertEqual(empty["selected"], [])
