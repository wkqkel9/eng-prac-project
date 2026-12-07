"""Compare the saved translation excerpts with the current public AWS pages."""

import argparse
import json
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from hashlib import sha256
from html.parser import HTMLParser
from itertools import repeat
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

CATALOG = Path(__file__).resolve().parents[1] / "data" / "aws_reading.json"
AWS_HOSTS = {"docs.aws.amazon.com", "aws.amazon.com"}
TRANSIENT_HTTP_CODES = {408, 425, 429, 500, 502, 503, 504}
MAX_BYTES = 8 * 1024 * 1024


def validate_url(url):
    target = urlsplit(url)
    if (target.scheme != "https" or target.hostname not in AWS_HOSTS
            or target.username or target.password or target.port not in (None, 443)):
        raise ValueError("허용된 AWS HTTPS 주소가 아닙니다.")


class AwsRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_page(url):
    validate_url(url)
    request = Request(url, headers={"User-Agent": "AWS-Reading-Monitor/1.0",
                                    "Accept": "text/html", "Accept-Language": "en-US,en;q=0.9"})
    opener = build_opener(AwsRedirectHandler)
    for attempt in range(2):
        try:
            with opener.open(request, timeout=12) as response:
                if response.headers.get_content_type() not in {"text/html", "application/xhtml+xml"}:
                    raise ValueError("AWS 응답이 HTML 문서가 아닙니다.")
                body = response.read(MAX_BYTES + 1)
                if len(body) > MAX_BYTES:
                    raise ValueError("AWS 응답이 8MB를 초과합니다.")
                return body.decode(response.headers.get_content_charset() or "utf-8")
        except HTTPError as error:
            if attempt or error.code not in TRANSIENT_HTTP_CODES:
                raise
            error.close()
        except (URLError, OSError):
            if attempt:
                raise
        sleep(2)


def normalize(text):
    text = unicodedata.normalize("NFKC", text).replace("\u00ad", "")
    text = text.translate(str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"'}))
    return " ".join(text.split())


class PageText(HTMLParser):
    ignored_tags = {"script", "style", "template", "noscript", "head", "svg", "nav", "footer"}
    block_tags = {"article", "aside", "br", "dd", "div", "dl", "dt", "footer",
                  "h1", "h2", "h3", "h4", "header", "li", "main", "nav", "p",
                  "section", "table", "td", "tr", "ul", "ol"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ignored = []
        self.parts = []
        self.scope = None
        self.scope_depth = 0
        self.finished = False

    def handle_starttag(self, tag, attrs):
        if self.finished:
            return
        if self.scope is None:
            if tag == "main" or dict(attrs).get("id") == "main-col-body":
                self.scope = tag
                self.scope_depth = 1
            return
        if tag == self.scope:
            self.scope_depth += 1
        if tag in self.ignored_tags:
            self.ignored.append(tag)
        elif not self.ignored and tag in self.block_tags:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if self.scope is None or self.finished:
            return
        if tag == self.scope:
            self.scope_depth -= 1
            if self.scope_depth == 0:
                self.finished = True
                return
        if self.ignored:
            if tag == self.ignored[-1]:
                self.ignored.pop()
        elif tag in self.block_tags:
            self.parts.append(" ")

    def handle_data(self, data):
        if self.scope and not self.finished and not self.ignored:
            self.parts.append(data)


@dataclass(frozen=True)
class Observation:
    title: str
    url: str
    excerpt_hash: str
    body_hash: str | None = None
    excerpt_found: bool = False
    error_code: str | None = None
    error_message: str | None = None


def observe_source(source, fetch):
    title, url, excerpt = (source[key] for key in ("title", "url", "excerpt"))
    excerpt_text = normalize(excerpt)
    excerpt_hash = sha256(excerpt_text.encode()).hexdigest()
    try:
        validate_url(url)
        page = PageText()
        page.feed(fetch(url))
        page.close()
        body = normalize("".join(page.parts))
        if not body or not page.finished:
            raise ValueError("AWS 응답에서 본문을 찾지 못했습니다.")
        return Observation(title, url, excerpt_hash, sha256(body.encode()).hexdigest(), excerpt_text in body)
    except HTTPError as error:
        error.close()
        return Observation(title, url, excerpt_hash, error_code=f"http:{error.code}",
                           error_message=f"HTTP {error.code}")
    except (OSError, ValueError, LookupError) as error:
        return Observation(title, url, excerpt_hash, error_code=type(error).__name__,
                           error_message=f"가져오기 실패 ({str(error)[:350]})")


def observe_sources(sources, fetch=fetch_page):
    with ThreadPoolExecutor(max_workers=6) as executor:
        return list(executor.map(observe_source, sources, repeat(fetch)))


def observation_issue(observation, previous=None):
    if observation.error_code:
        return observation.error_message
    if not previous or previous["excerpt"] != observation.excerpt_hash:
        if not observation.excerpt_found:
            return "저장된 발췌문을 현재 원문에서 찾지 못했습니다."
    elif previous["body"] != observation.body_hash:
        return "AWS 원문 본문이 변경됐습니다. 번역 자료를 확인해 주세요."
    return None


def check_sources(sources, fetch=fetch_page, fingerprints=None):
    issues = []
    if fingerprints is None:
        fingerprints = {}
    for observation in observe_sources(sources, fetch):
        issue = observation_issue(observation, fingerprints.get(observation.url))
        if issue:
            issues.append(f"{observation.title} — {issue}\n{observation.url}")
        if observation.body_hash:
            fingerprints[observation.url] = {
                "excerpt": observation.excerpt_hash,
                "body": observation.body_hash,
            }
    return issues


def load_sources(path):
    sources = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(sources, list) or not sources:
        raise ValueError("AWS 번역 자료 목록이 비어 있거나 목록 형식이 아닙니다.")
    for index, source in enumerate(sources, 1):
        if not isinstance(source, dict) or any(
            not isinstance(source.get(key), str) or not source[key].strip()
            for key in ("title", "url", "excerpt")
        ):
            raise ValueError(f"{index}번째 자료의 제목, 주소, 발췌문을 확인해 주세요.")
    return sources


def read_state(path):
    if not path or not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or any(
        not isinstance(entry, dict) or set(entry) != {"excerpt", "body"}
        or any(not isinstance(value, str) for value in entry.values())
        for entry in data.values()
    ):
        raise ValueError("원문 변경 확인 기록의 형식이 올바르지 않습니다.")
    return data


def write_state(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", dir=path.parent, encoding="utf-8", delete=False) as file:
            temporary = Path(file.name)
            json.dump(state, file, indent=2, sort_keys=True)
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main(argv=None, fetch=fetch_page):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", nargs="?", type=Path, default=CATALOG)
    parser.add_argument("--state", type=Path, help="Path for saved AWS document fingerprints.")
    args = parser.parse_args(argv)
    try:
        sources = load_sources(args.catalog)
    except (OSError, ValueError) as error:
        print(f"AWS 번역 자료 목록을 읽지 못했습니다. {error}")
        return 2

    try:
        fingerprints = read_state(args.state)
        issues = check_sources(sources, fetch, fingerprints)
        if args.state:
            urls = {source["url"] for source in sources}
            write_state(args.state, {url: entry for url, entry in fingerprints.items() if url in urls})
    except (OSError, ValueError) as error:
        print(f"AWS 원문 변경 확인 기록을 처리하지 못했습니다. {error}")
        return 2
    if issues:
        print(f"AWS 번역 자료 {len(sources)}개 중 {len(issues)}개를 확인해 주세요.\n")
        print("\n\n".join(issues))
        return 1

    print(f"AWS 원문 {len(sources)}개를 가져왔으며 새 변경이나 오류가 없습니다.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
