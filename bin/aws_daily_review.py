"""Collect AWS articles and persist the administrator's daily decision."""

import json
import re
from hashlib import sha256
import sqlite3
from contextlib import closing
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

FEED_URL = "https://aws.amazon.com/blogs/aws/feed/"
ARTICLE_COUNT = 7
LEGACY_DISCORD_ARTICLE_COUNT = 5
FEED_LIMIT = 2_000_000
ARTICLE_URL = re.compile(r"https://aws\.amazon\.com/blogs/aws/[a-zA-Z0-9_-]+/?")
SEOUL = ZoneInfo("Asia/Seoul")


class InsufficientFeedArticles(ValueError):
    def __init__(self, requested, available):
        super().__init__(f"AWS feed contained fewer than {requested} eligible articles")
        self.available = available


def today():
    return datetime.now(SEOUL).date().isoformat()


def daily_practice_article(item):
    url = item["url"]
    if not ARTICLE_URL.fullmatch(url):
        return None
    excerpt = item.get("excerpt") or item.get("summary") or item["title"]
    return {
        "id": "aws-blog-" + sha256((url + "\n" + excerpt).encode()).hexdigest()[:24],
        "title": item["title"],
        "url": url,
        "source_title": "AWS News Blog",
        "excerpt": excerpt,
        "category": "AWS 블로그",
        "level": "RSS 발췌",
        "attribution": "Amazon Web Services",
        "content_changes": "공식 RSS 소개문에서 발췌",
        "terms": [],
        "daily": True,
    }


class DescriptionText(HTMLParser):
    BLOCK_TAGS = {"blockquote", "br", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ol", "p", "pre", "ul"}
    HIDDEN_TAGS = {"script", "style"}

    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = False

    def handle_starttag(self, tag, attrs):
        if tag in self.HIDDEN_TAGS:
            self.hidden = True
        elif tag in self.BLOCK_TAGS:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in self.HIDDEN_TAGS:
            self.hidden = False
        elif tag in self.BLOCK_TAGS:
            self.parts.append(" ")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def parse_feed(raw, *, avoid=(), exclude=(), count=None):
    if len(raw) > FEED_LIMIT or b"\x00" in raw or b"<!DOCTYPE" in raw:
        raise ValueError("Invalid AWS feed")
    try:
        root = ElementTree.fromstring(raw)
    except ElementTree.ParseError as error:
        raise ValueError("Invalid AWS feed") from error

    count = ARTICLE_COUNT if count is None else count
    articles, seen = [], set(exclude)
    for entry in root.findall("channel/item"):
        link = entry.findtext("link", "").strip()
        if not ARTICLE_URL.fullmatch(link):
            continue
        link = link.rstrip("/") + "/"
        title = " ".join(entry.findtext("title", "").split())
        if not title or link in seen:
            continue
        description = DescriptionText()
        description.feed(entry.findtext("description", ""))
        description.close()
        summary = " ".join("".join(description.parts).split())
        excerpt = summary if len(summary) <= 650 else summary[:649].rsplit(" ", 1)[0] + "…"
        if len(summary) > 160:
            summary = summary[:159].rsplit(" ", 1)[0] + "…"
        articles.append({"title": title[:240], "url": link, "summary": summary, "excerpt": excerpt})
        seen.add(link)
    if len(articles) < count:
        raise InsufficientFeedArticles(count, len(articles))
    return sorted(articles, key=lambda article: article["url"] in avoid)[:count]


def collect_articles(*, avoid=(), exclude=(), count=None):
    request = Request(FEED_URL, headers={"User-Agent": "typing-aws-review/1.0"})
    with urlopen(request, timeout=10) as response:
        return parse_feed(response.read(FEED_LIMIT + 1), avoid=avoid, exclude=exclude, count=count)


def valid_day(day):
    if not isinstance(day, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", day):
        raise ValueError("Invalid review date")
    date.fromisoformat(day)
    return day


def valid_execution(execution):
    if not isinstance(execution, str) or not re.fullmatch(r"[0-9]{1,20}", execution):
        raise ValueError("Invalid execution")
    return execution


def signed_resume_path(execution, url):
    path = f"/webhook-waiting/{valid_execution(execution)}"
    if not isinstance(url, str) or len(url) > 1024:
        raise ValueError("Missing n8n resume URL")
    parts = urlsplit(url)
    query = parse_qs(parts.query, strict_parsing=True, max_num_fields=1)
    token, = query.get("signature", [""])
    if parts.scheme not in ("http", "https") or parts.path != path or not re.fullmatch(r"[A-Za-z0-9_-]{64}", token):
        raise ValueError("Invalid n8n resume URL")
    # The monitor always contacts its configured local n8n service.
    return f"{path[1:]}?signature={token}"


class ReviewQueue:
    def __init__(self, path: Path):
        self.path = path
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""
                CREATE TABLE IF NOT EXISTS aws_daily_reviews (
                    day TEXT PRIMARY KEY,
                    execution TEXT NOT NULL UNIQUE,
                    articles TEXT NOT NULL,
                    selected TEXT,
                    reviewed_by TEXT,
                    submitted_at TEXT,
                    completed_at TEXT,
                    resume_path TEXT
                )
            """)
            columns = {column["name"] for column in db.execute("PRAGMA table_info(aws_daily_reviews)")}
            if "resume_path" not in columns:
                db.execute("ALTER TABLE aws_daily_reviews ADD COLUMN resume_path TEXT")
            if "discord_notified" not in columns:
                db.execute("ALTER TABLE aws_daily_reviews ADD COLUMN discord_notified INTEGER NOT NULL DEFAULT 0")
            if "discord_channel" not in columns:
                db.execute("ALTER TABLE aws_daily_reviews ADD COLUMN discord_channel TEXT")
            db.execute("""
                CREATE TABLE IF NOT EXISTS aws_discord_candidate_lists (
                    execution TEXT PRIMARY KEY,
                    revision INTEGER NOT NULL DEFAULT 0,
                    seen TEXT NOT NULL,
                    delivered_revision INTEGER NOT NULL DEFAULT -1,
                    message_id TEXT
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS aws_review_publications (
                    day TEXT PRIMARY KEY,
                    execution TEXT NOT NULL,
                    articles TEXT NOT NULL,
                    selected TEXT NOT NULL,
                    completed_at TEXT NOT NULL
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS aws_review_superseded (
                    execution TEXT PRIMARY KEY,
                    day TEXT NOT NULL
                )
            """)
            db.execute("""
                INSERT OR IGNORE INTO aws_review_publications
                SELECT day, execution, articles, selected, completed_at
                FROM aws_daily_reviews WHERE completed_at IS NOT NULL
            """)
            pending_legacy = db.execute("""
                SELECT execution, articles FROM aws_daily_reviews
                WHERE discord_channel IS NOT NULL AND completed_at IS NULL
                    AND execution NOT IN (SELECT execution FROM aws_discord_candidate_lists)
            """).fetchall()
            for batch in pending_legacy:
                articles = json.loads(batch["articles"])
                if len(articles) >= LEGACY_DISCORD_ARTICLE_COUNT:
                    if len(articles) > ARTICLE_COUNT:
                        db.execute("UPDATE aws_daily_reviews SET articles = ? WHERE execution = ?",
                                   (json.dumps(articles[:ARTICLE_COUNT], ensure_ascii=False), batch["execution"]))
                    self._add_discord_list(db, batch["execution"], articles)

    def connect(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        return db

    def execution(self, day):
        with closing(self.connect()) as db:
            row = db.execute("SELECT execution FROM aws_daily_reviews WHERE day = ?", (valid_day(day),)).fetchone()
        return row["execution"] if row else None

    def current(self, day):
        with closing(self.connect()) as db:
            row = db.execute("SELECT * FROM aws_daily_reviews WHERE day = ?", (valid_day(day),)).fetchone()
        return self.public_batch(row)

    def create(self, day, execution, articles, *, replace=None, resume_path=None, discord_channel=None):
        valid_day(day)
        valid_execution(execution)
        if replace is not None:
            valid_execution(replace)
        if len(articles) != ARTICLE_COUNT or len({article["url"] for article in articles}) != ARTICLE_COUNT:
            raise ValueError(f"Expected {ARTICLE_COUNT} distinct articles")
        if discord_channel is not None:
            valid_execution(discord_channel)
        result = {"day": day, "wait": False}
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM aws_review_superseded WHERE execution = ?", (execution,)).fetchone():
                return result
            row = db.execute("SELECT * FROM aws_daily_reviews WHERE day = ?", (day,)).fetchone()
            if row and row["execution"] == execution:
                return {"day": day, "wait": row["completed_at"] is None and row["discord_channel"] is None}
            if row:
                if row["discord_channel"] or row["execution"] != replace or (row["submitted_at"] and not row["completed_at"]):
                    return result
                db.execute("INSERT INTO aws_review_superseded VALUES (?, ?)", (replace, day))
                db.execute("DELETE FROM aws_daily_reviews WHERE day = ?", (day,))
                if row["completed_at"] is None:
                    result["superseded"] = replace
                    result["superseded_path"] = row["resume_path"]
            elif replace is not None:
                return result
            db.execute("""
                INSERT INTO aws_daily_reviews (day, execution, articles, resume_path, discord_channel)
                VALUES (?, ?, ?, ?, ?)
            """, (day, execution, json.dumps(articles, ensure_ascii=False), resume_path, discord_channel))
            if discord_channel:
                self._add_discord_list(db, execution, articles)
            result["wait"] = discord_channel is None
        return result

    def published(self, day):
        with closing(self.connect()) as db:
            row = db.execute("SELECT * FROM aws_review_publications WHERE day = ?", (valid_day(day),)).fetchone()
        batch = self.public_batch(row)
        return [batch["articles"][index] for index in batch["selected"]] if batch else None

    @staticmethod
    def public_batch(row):
        if row is None:
            return None
        return {
            "day": row["day"],
            "execution": row["execution"],
            "articles": json.loads(row["articles"]),
            "selected": json.loads(row["selected"]) if row["selected"] is not None else None,
            "completed_at": row["completed_at"],
            "discord_review": bool(row["discord_channel"]) if "discord_channel" in row.keys() else False,
        }

    def overview(self, day=None):
        if day is not None:
            valid_day(day)
        with closing(self.connect()) as db:
            db.execute("BEGIN")
            pending = db.execute("""
                SELECT day, submitted_at FROM aws_daily_reviews
                WHERE completed_at IS NULL ORDER BY day
            """).fetchall()
            latest = db.execute("""
                SELECT * FROM aws_review_publications ORDER BY completed_at DESC, day DESC LIMIT 1
            """).fetchone()
            current_day = today()
            current = db.execute("SELECT * FROM aws_daily_reviews WHERE day = ?", (current_day,)).fetchone()
            chosen_day = day or (current_day if current and current["completed_at"] is None else
                                 pending[0]["day"] if pending else None)
            chosen = db.execute("SELECT * FROM aws_daily_reviews WHERE day = ?", (chosen_day,)).fetchone()
            published = db.execute("SELECT * FROM aws_review_publications WHERE day = ?", (current_day,)).fetchone()
        return {
            "pending": [{"day": row["day"], "submitted": row["submitted_at"] is not None} for row in pending],
            "batch": self.public_batch(chosen),
            "today": current_day,
            "current": self.public_batch(current),
            "today_publication": self.public_batch(published),
            "latest": self.public_batch(latest),
        }

    def submit(self, day, selected, reviewer, *, revision=None):
        valid_day(day)
        if not isinstance(selected, list) or any(type(index) is not int for index in selected):
            raise ValueError("Invalid article selection")
        selected = sorted(selected)
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM aws_daily_reviews WHERE day = ?", (day,)).fetchone()
            if row is None or (revision is not None and row["execution"] != valid_execution(revision)):
                raise ValueError("Review not found or changed")
            if row["discord_channel"]:
                raise ValueError("Review is managed in Discord")
            article_count = len(json.loads(row["articles"]))
            if (len(selected) != len(set(selected))
                    or any(not 0 <= index < article_count for index in selected)):
                raise ValueError("Invalid article selection")
            if row["selected"] is None:
                db.execute("""
                    UPDATE aws_daily_reviews SET selected = ?, reviewed_by = ?, submitted_at = ? WHERE day = ?
                """, (json.dumps(selected), reviewer, datetime.now(timezone.utc).isoformat(), day))
            elif json.loads(row["selected"]) != selected:
                raise ValueError("Review already submitted")
        return {"execution": row["execution"], "selected": selected, "completed": row["completed_at"] is not None,
                "resume_path": row["resume_path"]}

    def next_discord_notice(self):
        with closing(self.connect()) as db:
            row = db.execute("""
                SELECT day, execution, articles FROM aws_daily_reviews
                WHERE selected IS NULL AND discord_notified = 0 AND discord_channel IS NULL ORDER BY day LIMIT 1
            """).fetchone()
        if row is None:
            return None
        return {"day": row["day"], "revision": row["execution"], "count": len(json.loads(row["articles"]))}

    def mark_discord_notified(self, revision):
        with closing(self.connect()) as db, db:
            db.execute("UPDATE aws_daily_reviews SET discord_notified = 1 WHERE execution = ?",
                       (valid_execution(revision),))

    @staticmethod
    def _add_discord_list(db, execution, articles):
        db.execute("INSERT INTO aws_discord_candidate_lists (execution, seen) VALUES (?, ?)",
                   (execution, json.dumps([article["url"] for article in articles])))

    def discord_deliveries(self, channel):
        with closing(self.connect()) as db:
            rows = db.execute("""
                SELECT batch.day, batch.execution, batch.articles, batch.selected, batch.completed_at,
                       state.revision, state.message_id
                FROM aws_discord_candidate_lists AS state JOIN aws_daily_reviews AS batch USING (execution)
                WHERE batch.discord_channel = ? AND state.delivered_revision < state.revision
                ORDER BY batch.day DESC LIMIT 5
            """, (channel,)).fetchall()
        return [{**dict(row), "articles": json.loads(row["articles"]),
                 "selected": json.loads(row["selected"]) if row["selected"] is not None else None} for row in rows]

    def mark_discord_delivered(self, execution, revision, message_id):
        with closing(self.connect()) as db, db:
            db.execute("""
                UPDATE aws_discord_candidate_lists
                SET delivered_revision = ?, message_id = ?
                WHERE execution = ? AND delivered_revision <= ? AND revision >= ?
            """, (revision, message_id, execution, revision, revision))

    @staticmethod
    def _open_discord_list(db, execution, revision, channel):
        batch = db.execute("""
            SELECT batch.*, state.revision, state.seen
            FROM aws_daily_reviews AS batch JOIN aws_discord_candidate_lists AS state USING (execution)
            WHERE batch.execution = ? AND batch.discord_channel = ?
        """, (valid_execution(execution), channel)).fetchone()
        if batch is None:
            raise ValueError("이 검토 목록을 찾을 수 없어요.")
        if batch["completed_at"]:
            raise ValueError("이미 반영된 목록이에요.")
        if batch["revision"] != revision:
            raise ValueError("목록이 바뀌었어요. 업데이트된 목록에서 다시 선택해 주세요.")
        return batch

    def discord_refresh_context(self, execution, revision, channel):
        with closing(self.connect()) as db:
            batch = self._open_discord_list(db, execution, revision, channel)
            return set(json.loads(batch["seen"])), len(json.loads(batch["articles"]))

    def discord_pending_articles(self, execution, revision, channel):
        with closing(self.connect()) as db:
            batch = self._open_discord_list(db, execution, revision, channel)
            return json.loads(batch["articles"])

    def replace_discord(self, execution, revision, channel, indexes, replacements):
        indexes = sorted(indexes)
        urls = {article["url"] for article in replacements}
        if (not indexes or len(indexes) != len(set(indexes)) or len(indexes) != len(replacements)
                or len(urls) != len(replacements)):
            raise ValueError("교체할 글을 다시 선택해 주세요.")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            batch = self._open_discord_list(db, execution, revision, channel)
            articles = json.loads(batch["articles"])
            if any(not 0 <= index < len(articles) for index in indexes):
                raise ValueError("교체할 글을 다시 선택해 주세요.")
            seen = set(json.loads(batch["seen"]))
            if seen.intersection(urls):
                raise ValueError("이미 보여준 글이 포함돼 있어 목록을 유지했어요.")
            for index, replacement in zip(indexes, replacements):
                articles[index] = replacement
            db.execute("UPDATE aws_daily_reviews SET articles = ? WHERE execution = ?",
                       (json.dumps(articles, ensure_ascii=False), execution))
            db.execute("""
                UPDATE aws_discord_candidate_lists SET revision = revision + 1, seen = ? WHERE execution = ?
            """, (json.dumps(sorted(seen | urls)), execution))

    def publish_discord(self, execution, revision, channel, indexes=None):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            batch = self._open_discord_list(db, execution, revision, channel)
            article_count = len(json.loads(batch["articles"]))
            if indexes is None:
                indexes = list(range(article_count))
            if (not indexes or any(type(index) is not int or not 0 <= index < article_count for index in indexes)
                    or len(indexes) != len(set(indexes))):
                raise ValueError("반영할 글을 한 개 이상 선택해 주세요.")
            selected = json.dumps(sorted(indexes))
            timestamp = datetime.now(timezone.utc).isoformat()
            self._publish(db, batch, selected, timestamp)
            db.execute("""
                UPDATE aws_daily_reviews SET selected = ?, reviewed_by = 'Discord',
                    submitted_at = ?, completed_at = ? WHERE execution = ?
            """, (selected, timestamp, timestamp, execution))
            db.execute("UPDATE aws_discord_candidate_lists SET revision = revision + 1 WHERE execution = ?", (execution,))
        return len(indexes)

    def waiting_for_completion(self):
        with closing(self.connect()) as db:
            rows = db.execute("""
                SELECT execution, resume_path FROM aws_daily_reviews
                WHERE submitted_at IS NOT NULL AND completed_at IS NULL AND discord_channel IS NULL
                ORDER BY submitted_at LIMIT 20
            """).fetchall()
        return [(row["execution"], row["resume_path"]) for row in rows]

    def complete(self, day, execution):
        valid_day(day)
        valid_execution(execution)
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            retired = db.execute("SELECT 1 FROM aws_review_superseded WHERE execution = ? AND day = ?",
                                 (execution, day)).fetchone()
            if retired:
                return None
            row = db.execute("""
                SELECT * FROM aws_daily_reviews WHERE day = ? AND execution = ? AND submitted_at IS NOT NULL
                    AND discord_channel IS NULL
            """, (day, execution)).fetchone()
            if row is None:
                raise ValueError("No submitted decision for this execution")
            completed_at = row["completed_at"] or datetime.now(timezone.utc).isoformat()
            db.execute("UPDATE aws_daily_reviews SET completed_at = ? WHERE execution = ?", (completed_at, execution))
            self._publish(db, row, row["selected"], completed_at)
            return json.loads(row["selected"])

    @staticmethod
    def _publish(db, batch, selected, timestamp):
        db.execute("""
            INSERT INTO aws_review_publications (day, execution, articles, selected, completed_at)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET execution = excluded.execution,
                articles = excluded.articles, selected = excluded.selected, completed_at = excluded.completed_at
        """, (batch["day"], batch["execution"], batch["articles"], selected, timestamp))
