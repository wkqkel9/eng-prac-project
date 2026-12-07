"""Recommend a curriculum expression and wait for the learner's decision."""
from collections import Counter
from threading import Lock
from time import time
from pathlib import Path
import sqlite3
import os
import atexit
from typing import TypedDict
from uuid import uuid4

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt


class ReviewState(TypedDict, total=False):
    attempts: list[dict]
    plan: dict | None
    approved: bool


def recommend(state):
    attempts = Counter()
    misses = Counter()
    for attempt in state["attempts"]:
        expression_id = attempt["expression_id"]
        attempts[expression_id] += 1
        if attempt["outcome"] in ("incorrect", "partial"):
            misses[expression_id] += 1
    if not misses:
        return {"plan": None}
    # Input is newest first. Ties favor the expression with the most recent miss.
    expression_id = max(misses, key=lambda key: (misses[key], misses[key] / attempts[key]))
    return {"plan": {
        "expression_id": expression_id,
        "attempts": attempts[expression_id],
        "misses": misses[expression_id],
        "size": 3,
    }}


def wait_for_decision(state):
    return {"approved": interrupt(state["plan"]) is True}


_db_path = Path(os.getenv("REVIEW_DB", str(Path(__file__).parent / "data" / "review.db")))
_db_path.parent.mkdir(parents=True, exist_ok=True)
_db = sqlite3.connect(_db_path, check_same_thread=False)
atexit.register(_db.close)
_db.execute("CREATE TABLE IF NOT EXISTS review_pending (thread_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires REAL NOT NULL)")
_db.commit()
_checkpoints = SqliteSaver(_db)
_graph = (
    StateGraph(ReviewState)
    .add_node("recommend", recommend)
    .add_node("wait_for_decision", wait_for_decision)
    .add_edge(START, "recommend")
    .add_conditional_edges("recommend", lambda state: "preview" if state["plan"] else "empty",
                           {"preview": "wait_for_decision", "empty": END})
    .add_edge("wait_for_decision", END)
    .compile(checkpointer=_checkpoints)
)
_lock = Lock()
_TTL = 15 * 60
_MAX_PENDING = 1000


def _drop(thread_id):
    _db.execute("DELETE FROM review_pending WHERE thread_id=?", (thread_id,))
    _db.commit()
    _checkpoints.delete_thread(thread_id)


def propose(user_id, attempts):
    thread_id = uuid4().hex
    with _lock:
        now = time()
        for (key,) in _db.execute("SELECT thread_id FROM review_pending WHERE expires<=?", (now,)).fetchall():
            _drop(key)
        config = {"configurable": {"thread_id": thread_id}}
        result = _graph.invoke({"attempts": attempts}, config)
        if not result.get("__interrupt__"):
            _drop(thread_id)
            return None
        if _db.execute("SELECT count(*) FROM review_pending").fetchone()[0] >= _MAX_PENDING:
            _drop(_db.execute("SELECT thread_id FROM review_pending ORDER BY expires LIMIT 1").fetchone()[0])
        _db.execute("INSERT INTO review_pending VALUES (?,?,?)", (thread_id, user_id, now + _TTL))
        _db.commit()
        return {"thread_id": thread_id, **result["__interrupt__"][0].value}


def decide(user_id, thread_id, approved):
    with _lock:
        pending = _db.execute("SELECT user_id,expires FROM review_pending WHERE thread_id=?", (thread_id,)).fetchone()
        if not pending or pending[0] != user_id:
            return None
        if pending[1] <= time():
            _drop(thread_id)
            return None
        result = _graph.invoke(Command(resume=approved), {"configurable": {"thread_id": thread_id}})
        _drop(thread_id)
        return {"approved": result["approved"], "plan": result["plan"] if result["approved"] else None}


def pending_for(user_id):
    with _lock:
        row = _db.execute("SELECT thread_id FROM review_pending WHERE user_id=? AND expires>? ORDER BY expires DESC LIMIT 1", (user_id, time())).fetchone()
        if not row:
            return None
        state = _graph.get_state({"configurable": {"thread_id": row[0]}})
        return {"thread_id": row[0], **state.values["plan"]}


def clear_user(user_id):
    with _lock:
        for (thread_id,) in _db.execute("SELECT thread_id FROM review_pending WHERE user_id=?", (user_id,)).fetchall():
            _drop(thread_id)
