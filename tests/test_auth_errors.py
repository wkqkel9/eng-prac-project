import io
import unittest
import urllib.error
from email.message import Message
from unittest.mock import patch

import server


class AuthErrorsTest(unittest.TestCase):
    def login(self, upstream):
        handler = object.__new__(server.AgentHandler)
        handler._read_json = lambda: {"username": "test-user", "pwd": "test-password"}
        responses = []
        handler._send_json = lambda status, data: responses.append((status, data))
        with patch.object(server, "SUPABASE_URL", "https://example.supabase.co"), patch.object(server, "SUPABASE_ANON_KEY", "test-key"), patch("server.urllib.request.urlopen", **upstream):
            handler._handle_login()
        return responses[0]

    def test_connection_failure_returns_json_service_error(self):
        for error in (urllib.error.URLError("DNS lookup failed"), TimeoutError()):
            with self.subTest(error=type(error).__name__):
                status, data = self.login({"side_effect": error})
                self.assertEqual(503, status)
                self.assertIn("잠시 후", data["error"])
                self.assertNotIn("DNS", data["error"])

    def test_invalid_credentials_are_localized(self):
        error = urllib.error.HTTPError("https://example.supabase.co", 400, "Bad request", {}, io.BytesIO(b'{"error_code":"invalid_credentials"}'))
        status, data = self.login({"side_effect": error})
        self.assertEqual(401, status)
        self.assertEqual("아이디 또는 비밀번호를 확인해 주세요.", data["error"])

    def test_empty_upstream_response_is_not_success(self):
        response = unittest.mock.MagicMock()
        response.__enter__.return_value.read.return_value = b""
        status, data = self.login({"return_value": response})
        self.assertEqual(502, status)
        self.assertNotIn("token", data)

    def test_upstream_proxy_failure_returns_safe_json(self):
        error = urllib.error.HTTPError("https://example.supabase.co", 521, "Unavailable", {}, io.BytesIO(b"<html>upstream error</html>"))
        status, data = self.login({"side_effect": error})
        self.assertEqual(503, status)
        self.assertIn("잠시 후", data["error"])
        self.assertNotIn("html", data["error"])

    def test_success_preserves_session(self):
        response = unittest.mock.MagicMock()
        response.__enter__.return_value.read.return_value = b'{"access_token":"access-test","refresh_token":"refresh-test"}'
        status, data = self.login({"return_value": response})
        self.assertEqual(200, status)
        self.assertEqual("access-test", data["token"])
        self.assertEqual("refresh-test", data["refresh_token"])

    def test_refresh_shares_auth_rate_limit(self):
        limiter = server.IpRateLimiter(auth_limit=1)
        self.assertTrue(limiter.allow("192.0.2.15", "/api/login", now_ts=5)[0])
        allowed, retry_after = limiter.allow("192.0.2.15", "/api/refresh", now_ts=6)
        self.assertFalse(allowed)
        self.assertGreater(retry_after, 0)

    def test_client_address_uses_only_the_configured_ingress(self):
        handler = object.__new__(server.AgentHandler)
        handler.client_address = ("192.0.2.15", 40000)
        handler.headers = Message()
        handler.headers["X-Forwarded-For"] = "192.0.2.30"
        handler.headers["CF-Connecting-IP"] = "2001:0db8::10"

        with patch.object(server, "RENDER_PUBLIC_EDGE", False, create=True):
            self.assertEqual(handler._client_ip(), "192.0.2.15")
        with patch.object(server, "RENDER_PUBLIC_EDGE", True, create=True):
            self.assertEqual(handler._client_ip(), "2001:db8::10")
            handler.headers.replace_header("CF-Connecting-IP", "not-an-address")
            self.assertEqual(handler._client_ip(), "192.0.2.15")


if __name__ == "__main__":
    unittest.main()
