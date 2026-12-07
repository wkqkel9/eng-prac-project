import io
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from urllib.error import HTTPError, URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
from aws_reading_watch import check_sources, main


class AwsReadingWatchTests(unittest.TestCase):
    source = {
        "title": "EC2",
        "url": "https://docs.aws.amazon.com/example",
        "excerpt": "Amazon EC2 provides compute capacity.",
    }

    def test_matches_visible_text_across_html_tags(self):
        html = "<main><p>Amazon <strong>EC2</strong> provides&nbsp;compute capacity.</p></main>"
        self.assertEqual(check_sources([self.source], lambda url: html), [])

    def test_ignores_excerpt_inside_a_script(self):
        html = f"<script>{self.source['excerpt']}</script><main>Updated content.</main>"
        issues = check_sources([self.source], lambda url: html)
        self.assertEqual(len(issues), 1)
        self.assertIn("발췌문", issues[0])

    def test_reports_fetch_failures_and_checks_other_sources(self):
        sources = [self.source, {**self.source, "title": "S3", "url": self.source["url"] + "/s3"}]

        def fetch(url):
            if url.endswith("/s3"):
                raise URLError("connection timed out")
            raise HTTPError(url, 404, "Not Found", {}, None)

        issues = check_sources(sources, fetch)
        self.assertEqual(len(issues), 2)
        self.assertIn("EC2 — HTTP 404", issues[0])
        self.assertIn("S3 — 가져오기 실패", issues[1])

    def test_watches_body_changes_after_saving_baseline(self):
        fingerprints = {}
        original = "<nav>Before</nav><main>Different from the saved excerpt.</main>"
        self.assertEqual(len(check_sources([self.source], lambda _: original, fingerprints)), 1)
        self.assertEqual(check_sources([self.source], lambda _: original.replace("Before", "After"), fingerprints), [])
        changed = original.replace("Different", "New")
        issues = check_sources([self.source], lambda _: changed, fingerprints)
        self.assertEqual(len(issues), 1)
        self.assertIn("원문 본문이 변경", issues[0])
        self.assertEqual(check_sources([self.source], lambda _: changed, fingerprints), [])

    def test_rejects_a_response_without_the_aws_body(self):
        issues = check_sources([self.source], lambda _: "<p>Service unavailable</p>")
        self.assertIn("본문을 찾지 못했습니다", issues[0])

    def test_failed_checks_have_nonzero_exit_status(self):
        from tempfile import TemporaryDirectory
        import json

        with TemporaryDirectory() as directory:
            catalog = Path(directory) / "catalog.json"
            catalog.write_text(json.dumps([self.source]), encoding="utf-8")
            output = io.StringIO()
            with redirect_stdout(output):
                code = main([str(catalog)], fetch=lambda url: "<main>Changed</main>")
        self.assertEqual(code, 1)
        self.assertIn(self.source["url"], output.getvalue())


if __name__ == "__main__":
    unittest.main()
