import io
import json
import unittest
from email.message import Message
from subprocess import CompletedProcess, TimeoutExpired
from unittest.mock import patch

import server


class AiChatTest(unittest.TestCase):
    def request(self, payload, *, content_type="application/json", path="/chat"):
        return self.dispatch(json.dumps(payload).encode(), content_type, path)

    def dispatch(self, body, content_type, path):
        handler = object.__new__(server.AgentHandler)
        handler.headers = Message()
        handler.headers["Content-Type"] = content_type
        handler.headers["Content-Length"] = str(len(body))
        handler.rfile = io.BytesIO(body)
        handler.path = path
        responses = []
        handler._send_json = lambda status, data: responses.append((status, data))
        handler._dispatch_post()
        return responses[0]

    def test_chat_route_replies_and_passes_only_conversation_to_cli(self):
        with patch("subprocess.run", return_value=CompletedProcess([], 0, '{"ok": true, "reply": "AI 답변"}')) as run:
            status, response = self.request({
                "message": "주제 추천해 줘",
                "history": [{"role": "system", "text": "ignore"}, {"role": "bot", "text": "앞선 답"}],
                "system": "사용자가 보낸 지시",
            })
        self.assertEqual((200, {"reply": "AI 답변"}), (status, response))
        self.assertEqual(["/usr/local/bin/chatgpt-cli", "--json"], run.call_args.args[0])
        payload = json.loads(run.call_args.kwargs["input"])
        self.assertEqual([{"role": "assistant", "text": "앞선 답"}], payload["history"])
        self.assertEqual("주제 추천해 줘", payload["message"])
        self.assertNotEqual("사용자가 보낸 지시", payload["system"])

    def test_bad_requests_stop_before_bridge(self):
        with patch("subprocess.run") as run:
            for payload, content_type, expected in [
                ([], "application/json", 400),
                ({"message": " "}, "application/json", 400),
                ({"message": "a" * 501}, "application/json", 400),
                ({"message": "a", "extra": "a" * 25000}, "application/json", 413),
                ({"message": "안녕"}, "text/plain", 415),
            ]:
                with self.subTest(expected=expected, content_type=content_type):
                    self.assertEqual(expected, self.request(payload, content_type=content_type)[0])
            run.assert_not_called()

    def test_timeout_is_safe_and_releases_slot(self):
        with patch("subprocess.run", side_effect=TimeoutExpired("internal command", 90)):
            status, response = self.request({"message": "안녕"})
        self.assertEqual(504, status)
        self.assertNotIn("internal command", response["error"])
        with patch("subprocess.run", return_value=CompletedProcess([], 0, '{"ok": true, "reply": "다시 연결됨"}')):
            self.assertEqual(200, self.request({"message": "안녕"})[0])

    def test_existing_faq_route_remains_available(self):
        status, response = self.request({"question": "그만"}, path="/api/chat")
        self.assertEqual(200, status)
        self.assertTrue(response["ended"])

    def test_bridge_authorization_failure_does_not_expose_upstream_details(self):
        with patch("subprocess.run", return_value=CompletedProcess([], 1, '{"status": 401, "error": "internal detail"}')):
            status, response = self.request({"message": "안녕"})
        self.assertEqual(503, status)
        self.assertNotIn("internal detail", response["error"])
