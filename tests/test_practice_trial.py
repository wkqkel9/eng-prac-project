import json
import tempfile
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from threading import Thread
from unittest.mock import patch
from uuid import uuid4

import server
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from practice_trial import TrialQuota, TrialExhausted, TrialPending


class TrialQuotaTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.quota = TrialQuota(Path(directory.name) / "learning.db")

    def test_each_feature_has_its_own_quota(self):
        for feature in ("writing", "interview", "aws-reading"):
            for index in range(10):
                self.assertEqual(self.quota.status("guest", feature)["used"], index)
                key = str(index)
                self.quota.reserve("guest", feature, key)
                self.quota.finish("guest", feature, key, success=True)
            with self.assertRaises(TrialExhausted):
                self.quota.reserve("guest", feature, "extra")
        self.assertEqual(self.quota.status("other", "writing")["used"], 0)

    def test_failed_request_is_refunded_and_successful_retry_is_free(self):
        self.assertTrue(self.quota.reserve("guest", "interview", "retry"))
        self.quota.finish("guest", "interview", "retry", success=False)
        self.assertEqual(self.quota.status("guest", "interview")["used"], 0)
        self.assertTrue(self.quota.reserve("guest", "interview", "retry"))
        self.quota.finish("guest", "interview", "retry", success=True)
        self.assertFalse(self.quota.reserve("guest", "interview", "retry"))
        self.assertEqual(self.quota.status("guest", "interview")["used"], 1)

    def test_concurrency_reserves_at_most_ten(self):
        def reserve(index):
            try:
                return self.quota.reserve("guest", "writing", str(index))
            except (TrialExhausted, TrialPending):
                return False

        with ThreadPoolExecutor(max_workers=12) as pool:
            self.assertEqual(sum(pool.map(reserve, range(20))), 10)


class TrialHTTPTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patcher = patch.object(server, "ACTIVITY_DB", Path(directory.name) / "learning.db")
        patcher.start()
        self.addCleanup(patcher.stop)
        limiter_patcher = patch.object(server, "RATE_LIMITER", server.IpRateLimiter(ai_limit=200, auth_limit=200))
        limiter_patcher.start()
        self.addCleanup(limiter_patcher.stop)

        class Handler(server.AgentHandler):
            def _dispatch_post(self):
                if self.path == "/api/assess":
                    body = self._read_json()
                    status = 200 if body.get("user_text") else 400
                    self._send_json(status, {"outcome": "correct"})
                    return
                super()._dispatch_post()

            def log_message(self, *_args):
                pass

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(httpd.server_close)
        Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.shutdown)
        self.address = httpd.server_address
        self.cookie = ""

    def request(self, path, body=None, headers=None):
        connection = HTTPConnection(*self.address, timeout=5)
        headers = {"Cookie": self.cookie, **(headers or {})}
        try:
            connection.request("GET" if body is None else "POST", path,
                               None if body is None else json.dumps(body), headers)
            response = connection.getresponse()
            cookie = response.getheader("Set-Cookie")
            self.set_cookie = cookie
            self.retry_after = response.getheader("Retry-After")
            if cookie:
                self.cookie = cookie.split(";", 1)[0]
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def test_guest_cookie_flags_follow_https_configuration(self):
        for secure in (False, True):
            with self.subTest(secure=secure), patch.object(server, "SECURE_GUEST_COOKIE", secure, create=True):
                self.cookie = ""
                self.assertEqual(self.request("/api/practice/trial")[0], 200)
                self.assertIn("HttpOnly", self.set_cookie)
                self.assertIn("SameSite=Lax", self.set_cookie)
                self.assertEqual("Secure" in self.set_cookie.split("; "), secure)

    def test_refresh_returns_retry_after_when_auth_budget_is_used(self):
        with patch.object(server, "RATE_LIMITER", server.IpRateLimiter(auth_limit=1)), \
             patch.object(server, "_supabase", return_value={"access_token": "access", "refresh_token": "refresh"}):
            body = {"refresh_token": "fixture-refresh"}
            self.assertEqual(self.request("/api/refresh", body)[0], 200)
            status, payload = self.request("/api/refresh", body)
            self.assertEqual(status, 429)
            self.assertGreater(payload["retry_after"], 0)
            self.assertEqual(self.retry_after, str(payload["retry_after"]))

    def test_guest_routes_enforce_each_limit_and_keep_member_permission_check(self):
        status, initial = self.request("/api/practice/trial", headers={"X-Writing-Trial-Used": "9"})
        self.assertEqual(status, 200)
        self.assertEqual(initial["features"]["writing"]["used"], 9)
        self.assertEqual(self.request("/api/assess", {})[0], 400)
        self.assertEqual(self.request("/api/assess", {"user_text": "Done."})[1]["trial"]["used"], 10)
        self.assertEqual(self.request("/api/assess", {"user_text": "Done."})[1]["code"], "trial_exhausted")
        self.assertEqual(self.request("/api/generate_question", {})[0], 403)

        catalog = self.request("/api/practice/catalog")[1]
        article = catalog["articles"][0]["id"]
        translation = {"article_id": article, "translation": "번역 답변"}
        with patch.object(server, "_call_llm_json", return_value=None):
            for index in range(10):
                body = {**translation, "request_id": uuid4().hex}
                status, result = self.request("/api/practice/translation", body)
                self.assertEqual(status, 200, result)
                self.assertEqual(result["trial"]["used"], index + 1)
            self.assertEqual(self.request("/api/practice/translation", body)[1]["trial"]["used"], 10)
            status, result = self.request("/api/practice/translation", {**body, "request_id": uuid4().hex})
            self.assertEqual((status, result["code"]), (403, "trial_exhausted"))
            for index in range(10):
                status, result = self.request("/api/practice/interview/start", {
                    "scenario": "general", "limit": 3, "request_id": uuid4().hex,
                })
                self.assertEqual(status, 200, result)
                session = result["session"]
                status, result = self.request("/api/practice/interview/answer", {
                    "id": session["id"], "revision": session["revision"],
                    "answer": "I worked with my team to solve the problem.", "request_id": uuid4().hex,
                })
                self.assertEqual(status, 200, result)
                self.assertEqual(result["trial"]["used"], index + 1)
            self.assertEqual(self.request("/api/practice/interview/start", {})[0], 403)
        with patch.object(server, "_auth_user", return_value=None):
            self.assertEqual(self.request("/api/practice/translation", body,
                                          {"Authorization": "Bearer invalid"})[0], 401)
