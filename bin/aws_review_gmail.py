"""Associate Gmail threads with stored AWS reviews and accept explicit sent replies."""

import base64
import binascii
import re
import unicodedata
from contextlib import closing
from email.utils import parseaddr
from time import time_ns

from aws_daily_review import valid_execution

ADDRESS = re.compile(r"[a-z0-9.!#$%&'*+/=?^_{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+")
GMAIL_ID = re.compile(r"[a-zA-Z0-9_-]{1,100}")
SELECTION = re.compile(r"선정[ \t]+([1-9](?:[ \t]*,[ \t]*[1-9])*)")


def gmail_address(address):
    address = address.strip().lower() if isinstance(address, str) else ""
    if len(address) > 254 or not ADDRESS.fullmatch(address):
        raise ValueError("Invalid review Gmail address")
    return address


def message_selection(body, count):
    if not isinstance(body, str) or len(body) > 4096:
        return None
    try:
        raw = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))
        first_line = ""
        for line in raw.splitlines():
            first_line = line.decode("utf-8").strip()
            if first_line:
                break
    except (binascii.Error, ValueError):
        return None
    first_line = unicodedata.normalize("NFKC", first_line)
    if first_line == "선정 없음":
        return []
    match = SELECTION.fullmatch(first_line)
    if not match:
        return None
    selected = [int(number) - 1 for number in match[1].split(",")]
    if len(set(selected)) != len(selected) or any(index >= count for index in selected):
        return None
    return selected


def sent_by(message, address):
    labels = message.get("labels")
    sender = message.get("sender")
    return (isinstance(labels, list) and "SENT" in labels and "DRAFT" not in labels and "TRASH" not in labels
            and isinstance(sender, str) and parseaddr(sender)[1].lower() == address)


class GmailReviews:
    def __init__(self, queue):
        self.queue = queue
        with closing(queue.connect()) as db, db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS aws_review_gmail (
                    execution TEXT NOT NULL,
                    address TEXT NOT NULL,
                    polled_at INTEGER NOT NULL DEFAULT 0,
                    thread TEXT,
                    sent_message TEXT,
                    PRIMARY KEY (execution, address)
                )
            """)

    def next_job(self, address):
        address = gmail_address(address)
        with closing(self.queue.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("""
                SELECT review.*, mail.thread, mail.sent_message
                FROM aws_daily_reviews AS review
                LEFT JOIN aws_review_gmail AS mail ON mail.execution = review.execution AND mail.address = ?
                WHERE review.selected IS NULL
                ORDER BY COALESCE(mail.polled_at, 0), review.day LIMIT 1
            """, (address,)).fetchone()
            if row is None:
                return None
            db.execute("""
                INSERT INTO aws_review_gmail (execution, address, polled_at) VALUES (?, ?, ?)
                ON CONFLICT(execution, address) DO UPDATE SET polled_at = excluded.polled_at
            """, (row["execution"], address, time_ns()))
        job = {"address": address, "revision": row["execution"], "thread": row["thread"],
               "sent_message": row["sent_message"]}
        if row["thread"]:
            return job
        batch = self.queue.public_batch(row)
        entries = [
            f"{number}. {item['title']}\n{item.get('summary', '')}\n{item['url']}"
            for number, item in enumerate(batch["articles"], 1)
        ]
        job.update(
            subject=f"[AWS 글 검토] {batch['day']} · {row['execution']}",
            body="\n\n".join([
                f"{batch['day']} AWS 글 후보 {len(entries)}개",
                *entries,
                "이 메일에 답장해 주세요. 답장 첫 줄에 ‘선정 1, 3’처럼 원하는 번호를 쓰세요. "
                "고를 글이 없다면 ‘선정 없음’이라고 답장하세요.",
            ]),
        )
        return job

    def record_sent(self, address, revision, thread, sent_message):
        address, revision = gmail_address(address), valid_execution(revision)
        if any(not isinstance(value, str) or not GMAIL_ID.fullmatch(value) for value in (thread, sent_message)):
            raise ValueError("Invalid Gmail identifiers")
        with closing(self.queue.connect()) as db, db:
            db.execute("""
                INSERT INTO aws_review_gmail (execution, address, thread, sent_message) VALUES (?, ?, ?, ?)
                ON CONFLICT(execution, address) DO UPDATE SET
                    thread = excluded.thread, sent_message = excluded.sent_message
                WHERE aws_review_gmail.thread IS NULL
            """, (revision, address, thread, sent_message))

    def check_replies(self, address, revision, thread, messages):
        address, revision = gmail_address(address), valid_execution(revision)
        if not isinstance(thread, str) or not isinstance(messages, list):
            raise ValueError("Invalid Gmail thread")
        with closing(self.queue.connect()) as db:
            row = db.execute("""
                SELECT review.*, mail.sent_message
                FROM aws_daily_reviews AS review
                JOIN aws_review_gmail AS mail ON review.execution = mail.execution
                WHERE review.execution = ? AND mail.address = ? AND mail.thread = ?
                    AND review.selected IS NULL
            """, (revision, address, thread)).fetchone()
        if row is None:
            return None
        batch = self.queue.public_batch(row)
        after_notice = False
        for message in messages:
            if not isinstance(message, dict):
                continue
            if message.get("id") == row["sent_message"]:
                after_notice = True
                continue
            if not after_notice or not sent_by(message, address):
                continue
            selected = message_selection(message.get("body"), len(batch["articles"]))
            if selected is not None:
                try:
                    return self.queue.submit(batch["day"], selected, "gmail", revision=revision)
                except ValueError:
                    # The web admin may have submitted or refreshed this batch.
                    return None
        return None
