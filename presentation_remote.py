from collections import deque
from hashlib import sha256
import hmac
import os
from queue import Empty, Full, Queue
from threading import Lock
import time


DEFAULT_SLIDE_COUNT = 12
DEFAULT_TIMER_SECONDS = 180
DEFAULT_REMOTE_KEY_HASH = "86285045d9aba7ed878dda5be604ce09fa8a06da1786ad96b78915a093450d15"
MAX_SUBSCRIBERS = 64
POLL_ACTIVE_WINDOW_SECONDS = 15.0

ALLOWED_ACTIONS = frozenset({
    "next",
    "prev",
    "goto",
    "replay",
    "timer_toggle",
    "timer_reset",
    "notes_toggle",
    "overview_toggle",
    "zoom_toggle",
})


class RemoteControlError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class PresentationRemoteHub:
    """In-memory real-time sync hub connecting one authenticated remote controller to presentation screens."""

    def __init__(
        self,
        slide_count: int = DEFAULT_SLIDE_COUNT,
        default_key_hash: str = DEFAULT_REMOTE_KEY_HASH,
        max_subscribers: int = MAX_SUBSCRIBERS,
        auth_fail_limit: int = 20,
        auth_fail_window: float = 60.0,
    ):
        self._lock = Lock()
        self._slide_count = max(1, int(slide_count))
        self._default_key_hash = default_key_hash
        self._max_subscribers = max(1, int(max_subscribers))
        self._auth_fail_limit = max(1, int(auth_fail_limit))
        self._auth_fail_window = max(1.0, float(auth_fail_window))

        self._slide = 0
        self._seq = 0
        self._action_id = 0
        self._last_action = "init"
        self._updated_at = time.time()

        self._timer_running = False
        self._timer_base_seconds = DEFAULT_TIMER_SECONDS
        self._timer_started_at = None

        self._next_sub_id = 1
        self._subscribers: dict[int, tuple[str, Queue]] = {}
        self._recent_pollers: dict[str, float] = {}
        self._auth_failures: dict[str, deque] = {}

    def key_required(self) -> bool:
        return bool(os.getenv("PRESENTATION_REMOTE_KEY", "").strip())

    def verify_key(self, candidate) -> bool:
        env_key = os.getenv("PRESENTATION_REMOTE_KEY", "").strip()
        if not env_key:
            return True
        if not isinstance(candidate, str):
            return False
        token = candidate.strip()
        if not token or len(token) > 256:
            return False
        return hmac.compare_digest(token, env_key)

    def allow_auth_attempt(self, ip: str, now_ts=None) -> tuple[bool, int]:
        now_val = time.monotonic() if now_ts is None else now_ts
        cutoff = now_val - self._auth_fail_window
        key = ip or "unknown"
        with self._lock:
            if len(self._auth_failures) > 500:
                stale = [k for k, q in self._auth_failures.items() if not q or q[-1] <= cutoff]
                for k in stale:
                    del self._auth_failures[k]
            hits = self._auth_failures.get(key)
            if not hits:
                return True, 0
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self._auth_fail_limit:
                retry_after = max(1, int(self._auth_fail_window - (now_val - hits[0])) + 1)
                return False, retry_after
            return True, 0

    def record_auth_failure(self, ip: str, now_ts=None) -> None:
        now_val = time.monotonic() if now_ts is None else now_ts
        cutoff = now_val - self._auth_fail_window
        key = ip or "unknown"
        with self._lock:
            hits = self._auth_failures.setdefault(key, deque())
            while hits and hits[0] <= cutoff:
                hits.popleft()
            hits.append(now_val)

    def _current_remaining_locked(self, now_mono=None) -> int:
        if not self._timer_running or self._timer_started_at is None:
            return int(self._timer_base_seconds)
        now_val = time.monotonic() if now_mono is None else now_mono
        elapsed = int(max(0.0, now_val - self._timer_started_at))
        return int(self._timer_base_seconds - elapsed)

    def _presenter_count_locked(self, now_mono=None) -> int:
        now_val = time.monotonic() if now_mono is None else now_mono
        cutoff = now_val - POLL_ACTIVE_WINDOW_SECONDS
        stale = [cid for cid, ts in self._recent_pollers.items() if ts < cutoff]
        for cid in stale:
            del self._recent_pollers[cid]
        sse_presenters = sum(1 for role, _ in self._subscribers.values() if role == "presenter")
        return sse_presenters + len(self._recent_pollers)

    def _snapshot_locked(self) -> dict:
        return {
            "slide": self._slide,
            "slide_count": self._slide_count,
            "seq": self._seq,
            "action_id": self._action_id,
            "last_action": self._last_action,
            "timer_running": self._timer_running,
            "timer_remaining": self._current_remaining_locked(),
            "presenters": self._presenter_count_locked(),
            "updated_at": round(self._updated_at, 3),
        }

    def _broadcast_locked(self, payload: dict, exclude_sub_id=None) -> None:
        for sid, (_, q) in self._subscribers.items():
            if exclude_sub_id is not None and sid == exclude_sub_id:
                continue
            try:
                q.put_nowait(payload)
            except Full:
                try:
                    q.get_nowait()
                except Empty:
                    pass
                try:
                    q.put_nowait(payload)
                except Full:
                    pass

    def snapshot(self, presenter_poll_id: str = "") -> dict:
        with self._lock:
            before = self._presenter_count_locked()
            if presenter_poll_id:
                clean_id = str(presenter_poll_id).strip()[:64]
                if clean_id:
                    if len(self._recent_pollers) > 128 and clean_id not in self._recent_pollers:
                        oldest = min(self._recent_pollers, key=self._recent_pollers.get)
                        del self._recent_pollers[oldest]
                    self._recent_pollers[clean_id] = time.monotonic()
            snap = self._snapshot_locked()
            if snap["presenters"] != before:
                self._broadcast_locked(snap)
            return snap

    def subscribe(self, role: str = "presenter") -> tuple[int, Queue, dict]:
        clean_role = "remote" if role == "remote" else "presenter"
        with self._lock:
            if len(self._subscribers) >= self._max_subscribers:
                raise RemoteControlError("동시 연결 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.", 503)
            sub_id = self._next_sub_id
            self._next_sub_id += 1
            q: Queue = Queue(maxsize=32)
            before = self._presenter_count_locked()
            self._subscribers[sub_id] = (clean_role, q)
            snap = self._snapshot_locked()
            if snap["presenters"] != before:
                self._broadcast_locked(snap, exclude_sub_id=sub_id)
            return sub_id, q, snap

    def unsubscribe(self, sub_id: int) -> None:
        with self._lock:
            removed = self._subscribers.pop(sub_id, None)
            if removed and removed[0] == "presenter":
                self._broadcast_locked(self._snapshot_locked())

    def apply_command(self, action: str, slide=None) -> dict:
        if not isinstance(action, str) or action not in ALLOWED_ACTIONS:
            raise RemoteControlError("지원하지 않는 리모컨 명령입니다.", 400)
        with self._lock:
            now_mono = time.monotonic()
            if action == "next":
                self._slide = min(self._slide_count - 1, self._slide + 1)
            elif action == "prev":
                self._slide = max(0, self._slide - 1)
            elif action == "goto":
                if type(slide) is not int or slide < 0 or slide >= self._slide_count:
                    raise RemoteControlError("이동할 슬라이드 번호를 확인해 주세요.", 400)
                self._slide = slide
            elif action == "timer_toggle":
                if self._timer_running:
                    self._timer_base_seconds = self._current_remaining_locked(now_mono)
                    self._timer_running = False
                    self._timer_started_at = None
                else:
                    self._timer_running = True
                    self._timer_started_at = now_mono
            elif action == "timer_reset":
                self._timer_running = False
                self._timer_base_seconds = DEFAULT_TIMER_SECONDS
                self._timer_started_at = None

            self._seq += 1
            self._action_id += 1
            self._last_action = action
            self._updated_at = time.time()
            snap = self._snapshot_locked()
            self._broadcast_locked(snap)
            return snap

    def wait_for_update(self, since: int, timeout: float = 10.0, presenter_poll_id: str = "", role: str = "presenter") -> dict:
        clean_timeout = max(0.0, min(15.0, float(timeout)))
        clean_id = str(presenter_poll_id).strip()[:64] if presenter_poll_id else ""
        clean_role = "remote" if role == "remote" else "presenter"
        sub_id = None
        queue_obj = None

        with self._lock:
            before = self._presenter_count_locked()
            if clean_role == "presenter" and clean_id:
                if len(self._recent_pollers) > 128 and clean_id not in self._recent_pollers:
                    oldest = min(self._recent_pollers, key=self._recent_pollers.get)
                    del self._recent_pollers[oldest]
                self._recent_pollers[clean_id] = time.monotonic()
            snap = self._snapshot_locked()
            if snap["presenters"] != before:
                self._broadcast_locked(snap)
            if snap["seq"] > since or clean_timeout <= 0:
                return snap
            if len(self._subscribers) >= self._max_subscribers:
                return snap
            sub_id = self._next_sub_id
            self._next_sub_id += 1
            queue_obj = Queue(maxsize=8)
            # Register as "waiter" so we don't double-count presenter already tracked by clean_id.
            sub_role = "waiter" if (clean_role == "presenter" and clean_id) else clean_role
            self._subscribers[sub_id] = (sub_role, queue_obj)

        try:
            deadline = time.monotonic() + clean_timeout
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                try:
                    item = queue_obj.get(timeout=remaining)
                except Empty:
                    break
                if item is None:
                    break
                if clean_role == "remote" or item.get("seq", 0) > since:
                    return item
        finally:
            if sub_id is not None:
                with self._lock:
                    self._subscribers.pop(sub_id, None)
                    if clean_role == "presenter" and clean_id:
                        self._recent_pollers[clean_id] = time.monotonic()
        return self.snapshot(presenter_poll_id=clean_id if clean_role == "presenter" else "")

    def reset(self) -> None:
        with self._lock:
            self._slide = 0
            self._seq = 0
            self._action_id = 0
            self._last_action = "init"
            self._updated_at = time.time()
            self._timer_running = False
            self._timer_base_seconds = DEFAULT_TIMER_SECONDS
            self._timer_started_at = None
            self._recent_pollers.clear()
            self._auth_failures.clear()

    def close_all(self) -> None:
        with self._lock:
            for _, q in self._subscribers.values():
                try:
                    q.put_nowait(None)
                except Full:
                    pass
            self._subscribers.clear()


REMOTE_HUB = PresentationRemoteHub()
