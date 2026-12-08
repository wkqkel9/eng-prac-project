from hashlib import sha256
import json
import os
import threading
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

from presentation_remote import PresentationRemoteHub, RemoteControlError
import server


class PresentationRemoteHubTest(unittest.TestCase):
    def test_verify_key_allows_open_default_and_enforces_env_key(self):
        hub = PresentationRemoteHub()
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PRESENTATION_REMOTE_KEY", None)
            self.assertFalse(hub.key_required())
            self.assertTrue(hub.verify_key(""))
            self.assertTrue(hub.verify_key(None))

        with patch.dict(os.environ, {"PRESENTATION_REMOTE_KEY": "env-override-key"}, clear=False):
            self.assertTrue(hub.key_required())
            self.assertTrue(hub.verify_key("env-override-key"))
            self.assertFalse(hub.verify_key("wrong-token"))
            self.assertFalse(hub.verify_key(""))
            self.assertFalse(hub.verify_key(None))
            self.assertFalse(hub.verify_key("a" * 300))

    def test_slide_navigation_and_validation(self):
        hub = PresentationRemoteHub(slide_count=12)
        self.assertEqual(hub.snapshot()["slide"], 0)

        snap = hub.apply_command("prev")
        self.assertEqual(snap["slide"], 0)
        self.assertEqual(snap["seq"], 1)

        snap = hub.apply_command("next")
        self.assertEqual(snap["slide"], 1)

        snap = hub.apply_command("goto", slide=11)
        self.assertEqual(snap["slide"], 11)

        snap = hub.apply_command("next")
        self.assertEqual(snap["slide"], 11)

        with self.assertRaises(RemoteControlError):
            hub.apply_command("goto", slide=12)
        with self.assertRaises(RemoteControlError):
            hub.apply_command("goto", slide=-1)
        with self.assertRaises(RemoteControlError):
            hub.apply_command("goto", slide="3")
        with self.assertRaises(RemoteControlError):
            hub.apply_command("invalid_action")

    def test_timer_and_subscriber_broadcast(self):
        hub = PresentationRemoteHub(slide_count=12)
        sub_id, queue_obj, initial = hub.subscribe(role="presenter")
        try:
            self.assertEqual(initial["presenters"], 1)
            snap = hub.apply_command("timer_toggle")
            self.assertTrue(snap["timer_running"])
            # Initial broadcast for presenter join + command broadcast
            received = []
            while not queue_obj.empty():
                received.append(queue_obj.get_nowait())
            self.assertTrue(any(item["last_action"] == "timer_toggle" and item["timer_running"] for item in received))

            snap = hub.apply_command("timer_reset")
            self.assertFalse(snap["timer_running"])
            self.assertEqual(snap["timer_remaining"], 180)
        finally:
            hub.unsubscribe(sub_id)
        self.assertEqual(hub.snapshot()["presenters"], 0)

    def test_failed_auth_rate_limiting(self):
        hub = PresentationRemoteHub(auth_fail_limit=2, auth_fail_window=60.0)
        self.assertEqual(hub.allow_auth_attempt("198.51.100.10", now_ts=10.0), (True, 0))
        hub.record_auth_failure("198.51.100.10", now_ts=10.0)
        hub.record_auth_failure("198.51.100.10", now_ts=11.0)
        allowed, retry_after = hub.allow_auth_attempt("198.51.100.10", now_ts=12.0)
        self.assertFalse(allowed)
        self.assertGreater(retry_after, 0)
        self.assertEqual(hub.allow_auth_attempt("198.51.100.10", now_ts=80.0), (True, 0))


class PresentationRemoteHttpTest(unittest.TestCase):
    def setUp(self):
        server.REMOTE_HUB.reset()
        self.httpd = server.TypingHTTPServer(("127.0.0.1", 0), server.AgentHandler)
        self.port = self.httpd.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        server.REMOTE_HUB.close_all()
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        server.REMOTE_HUB.reset()

    def _post_json(self, path, payload, headers=None):
        req_headers = {"Content-Type": "application/json"}
        if headers:
            req_headers.update(headers)
        req = urllib.request.Request(
            self.base + path,
            data=json.dumps(payload).encode("utf-8"),
            headers=req_headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as res:
            return res.status, json.loads(res.read().decode("utf-8"))

    def test_remote_page_and_control_flow(self):
        with urllib.request.urlopen(self.base + "/remote", timeout=5) as res:
            self.assertEqual(res.status, 200)
            html = res.read().decode("utf-8")
            self.assertIn("remote.js", html)

        # Default keyless mode allows direct /remote access without a key.
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PRESENTATION_REMOTE_KEY", None)
            status, open_data = self._post_json("/api/presentation/remote/verify", {})
            self.assertEqual(status, 200)
            self.assertTrue(open_data["ok"])

        with patch.dict(os.environ, {"PRESENTATION_REMOTE_KEY": "live-http-test-key"}, clear=False):
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                self._post_json("/api/presentation/remote/verify", {}, headers={"X-Remote-Key": "wrong"})
            self.assertEqual(ctx.exception.code, 401)

            status, data = self._post_json("/api/presentation/remote/verify", {}, headers={"X-Remote-Key": "live-http-test-key"})
            self.assertEqual(status, 200)
            self.assertTrue(data["ok"])

            # Open an SSE stream as presenter and verify real-time push on remote control.
            sse_events = []
            ready = threading.Event()

            def read_sse():
                with urllib.request.urlopen(self.base + "/api/presentation/remote/stream?role=presenter", timeout=5) as stream:
                    while len(sse_events) < 2:
                        line = stream.readline().decode("utf-8")
                        if not line:
                            break
                        if line.startswith("data: "):
                            sse_events.append(json.loads(line[6:]))
                            if len(sse_events) == 1:
                                ready.set()

            reader = threading.Thread(target=read_sse, daemon=True)
            reader.start()
            self.assertTrue(ready.wait(timeout=3))

            status, ctrl = self._post_json(
                "/api/presentation/remote/control",
                {"action": "goto", "slide": 5},
                headers={"X-Remote-Key": "live-http-test-key"},
            )
            self.assertEqual(status, 200)
            self.assertEqual(ctrl["state"]["slide"], 5)

            reader.join(timeout=3)
            self.assertEqual(len(sse_events), 2)
            self.assertEqual(sse_events[1]["slide"], 5)
            self.assertEqual(sse_events[1]["last_action"], "goto")

    def test_long_poll_wakes_immediately_on_command(self):
        # Default keyless mode allows direct /remote access without a key.
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PRESENTATION_REMOTE_KEY", None)
            status, open_data = self._post_json("/api/presentation/remote/verify", {})
            self.assertEqual(status, 200)
            self.assertTrue(open_data["ok"])

        with patch.dict(os.environ, {"PRESENTATION_REMOTE_KEY": "live-http-test-key"}, clear=False):
            lp_result = []

            def run_long_poll():
                with urllib.request.urlopen(
                    self.base + "/api/presentation/remote/state?role=presenter&poll_id=p1&since=0&wait=5",
                    timeout=5,
                ) as res:
                    lp_result.append(json.loads(res.read().decode("utf-8")))

            lp_thread = threading.Thread(target=run_long_poll, daemon=True)
            lp_thread.start()
            import time as _time
            _time.sleep(0.1)
            status, ctrl = self._post_json(
                "/api/presentation/remote/control",
                {"action": "next"},
                headers={"X-Remote-Key": "live-http-test-key"},
            )
            self.assertEqual(status, 200)
            self.assertEqual(ctrl["state"]["slide"], 1)
            lp_thread.join(timeout=3)
            self.assertEqual(len(lp_result), 1)
            self.assertEqual(lp_result[0]["state"]["slide"], 1)
            self.assertEqual(lp_result[0]["state"]["presenters"], 1)


if __name__ == "__main__":
    unittest.main()
