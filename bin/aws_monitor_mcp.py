"""Read-only MCP tools, plus the local n8n inbox and its separate write routes."""

import asyncio
import json
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from hmac import compare_digest
from html import escape
from pathlib import Path
from string import Template
from time import time
from typing import Annotated
from urllib.parse import parse_qs
from urllib.request import Request, urlopen

import uvicorn
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

from aws_daily_review import ReviewQueue, collect_articles, daily_practice_article, signed_resume_path, today, valid_execution
from aws_monitor_store import Inbox
from aws_review_gmail import GmailReviews
from aws_reading_watch import CATALOG, Observation, load_sources, observe_sources

HOSTS = ("localhost", "127.0.0.1", "aws-monitor")
PORT = 8808
TIMEZONE = timezone(timedelta(hours=9))
MAX_PAYLOAD = 64 * 1024
PAGE_TEMPLATE = Template((CATALOG.parents[1] / "automation" / "inbox.html").read_text(encoding="utf-8"))
mcp = FastMCP(
    "my-agent AWS Reading",
    stateless_http=True,
    json_response=True,
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=[f"{host}:{PORT}" for host in HOSTS],
        allowed_origins=[f"http://{host}:{PORT}" for host in HOSTS],
    ),
)
READ_ONLY = ToolAnnotations(readOnlyHint=True, openWorldHint=True)


@lru_cache(maxsize=1)
def inbox():
    return Inbox(Path("/state/inbox.sqlite3"))


@lru_cache(maxsize=1)
def inbox_key():
    return Path("/run/secrets/inbox_key").read_bytes().strip()


Hash = Annotated[str, Field(pattern="^[0-9a-f]{64}$")]


class Reading(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=200)
    url: str = Field(min_length=1, max_length=1000)
    excerpt_hash: Hash
    body_hash: Hash | None
    excerpt_found: bool
    error_code: str | None = Field(max_length=80)
    error_message: str | None = Field(max_length=400)

    @model_validator(mode="after")
    def validate_result(self):
        if self.body_hash and (self.error_code or self.error_message):
            raise ValueError("Successful results cannot include errors")
        if not self.body_hash and not (self.error_code and self.error_message and not self.excerpt_found):
            raise ValueError("Failed results must include an error")
        return self


class Check(BaseModel):
    model_config = ConfigDict(extra="forbid")
    checked_at: float = Field(allow_inf_nan=False)
    observations: list[Reading] = Field(min_length=1, max_length=100)


@mcp.tool(annotations=READ_ONLY)
def list_aws_reading_sources() -> dict[str, list[dict[str, str]]]:
    """List public AWS source titles and URLs used by the translation practice."""
    return {"sources": [{"title": source["title"], "url": source["url"]} for source in load_sources(CATALOG)]}


@mcp.tool(annotations=READ_ONLY)
def inspect_aws_reading_sources() -> Check:
    """Fetch registered public AWS pages and compare each with the saved excerpt."""
    checked_at = time()
    observations = observe_sources(load_sources(CATALOG))
    return Check(checked_at=checked_at,
                 observations=[Reading(**asdict(item)) for item in observations])


async def read_body(request, limit):
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > limit:
            raise ValueError("Request is too large")
        payload.extend(chunk)
    return bytes(payload)


@mcp.custom_route("/api/checks", methods=["POST"])
async def receive_check(request):
    provided = request.headers.get("x-inbox-key", "").encode()
    if not compare_digest(provided, inbox_key()):
        return JSONResponse({"error": "Unauthorized"}, status_code=401)
    try:
        check = Check.model_validate_json(await read_body(request, MAX_PAYLOAD))
        now = time()
        if not now - 600 <= check.checked_at <= now + 30:
            raise ValueError("Check timestamp is outside the accepted window")
        catalog = {(row["url"], row["title"]) for row in load_sources(CATALOG)}
        readings = [(row.url, row.title) for row in check.observations]
        if len(readings) != len(catalog) or set(readings) != catalog:
            raise ValueError("Results must match the current source list")
    except (ValidationError, ValueError):
        return JSONResponse({"error": "Invalid check"}, status_code=400)

    observations = [Observation(**row.model_dump()) for row in check.observations]
    result = await asyncio.to_thread(inbox().record, observations, check.checked_at)
    return JSONResponse(result)


@lru_cache(maxsize=1)
def review_queue():
    return ReviewQueue(Path("/state/aws-daily-reviews.sqlite3"))


def post_to_n8n(path, payload):
    request = Request(
        f"http://n8n:5678/{path}",
        data=json.dumps(payload).encode(),
        headers={"X-Inbox-Key": inbox_key().decode("ascii"), "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=5) as response:
            return 200 <= response.status < 300
    except OSError:
        return False


def wake_review(execution, resume_path):
    return post_to_n8n(resume_path or f"webhook-waiting/{valid_execution(execution)}", {})


@mcp.custom_route("/api/aws-reviews", methods=["GET"])
@mcp.custom_route("/api/aws-reviews/{action}", methods=["POST"])
async def aws_reviews(request):
    if not compare_digest(request.headers.get("x-inbox-key", "").encode(), inbox_key()):
        return JSONResponse({"error": "Unauthorized"}, status_code=401)
    queue = review_queue()
    try:
        if request.method == "GET":
            result = await asyncio.to_thread(queue.overview, request.query_params.get("day"))
        else:
            action = request.path_params["action"]
            payload = json.loads(await read_body(request, 128 * 1024 if action == "gmail-check" else 4096))
            if not isinstance(payload, dict):
                raise ValueError("Invalid review payload")
            day = payload.get("day")
            if action == "collect":
                execution = valid_execution(payload.get("execution"))
                resume_path = signed_resume_path(execution, payload.get("resume_url"))
                replace = payload.get("replace")
                if replace is not None:
                    valid_execution(replace)
                current = await asyncio.to_thread(queue.current, day)
                if current and current["execution"] == execution:
                    result = {"day": day, "wait": current["completed_at"] is None}
                elif (current["execution"] if current else None) != replace:
                    result = {"day": day, "wait": False}
                else:
                    avoid = {item["url"] for item in current["articles"]} if current else set()
                    try:
                        articles = await asyncio.to_thread(collect_articles, avoid=avoid)
                    except (OSError, ValueError):
                        return JSONResponse({"error": "Could not collect AWS articles"}, status_code=503)
                    result = await asyncio.to_thread(queue.create, day, execution, articles, replace=replace, resume_path=resume_path)
                    if result.get("superseded"):
                        await asyncio.to_thread(wake_review, result.pop("superseded"), result.pop("superseded_path"))
            elif action == "recollect":
                if set(payload) != {"revision"}:
                    raise ValueError("Expected current revision")
                current = await asyncio.to_thread(queue.current, today())
                if (current["execution"] if current else None) != payload["revision"] or (
                    current and current["selected"] is not None and current["completed_at"] is None
                ):
                    return JSONResponse({"error": "Review changed or is being published"}, status_code=409)
                if not await asyncio.to_thread(post_to_n8n, "webhook/aws-daily-review-collect", payload):
                    return JSONResponse({"error": "Could not start collection"}, status_code=503)
                result = {"requested": True}
            elif action == "published":
                published_day = today()
                items = await asyncio.to_thread(queue.published, published_day)
                articles = [] if items is None else [daily_practice_article(item) for item in items]
                result = {"day": published_day, "published": items is not None,
                          "articles": [article for article in articles if article is not None]}
            elif action == "submit":
                reviewer = payload.get("reviewer")
                if not isinstance(reviewer, str) or not 1 <= len(reviewer) <= 100:
                    raise ValueError("Invalid reviewer")
                revision = valid_execution(payload.get("revision"))
                decision = await asyncio.to_thread(queue.submit, day, payload.get("selected"), reviewer, revision=revision)
                if not decision["completed"]:
                    await asyncio.to_thread(wake_review, decision["execution"], decision["resume_path"])
                result = {"selected": decision["selected"]}
            elif action == "complete":
                selected = await asyncio.to_thread(queue.complete, day, payload.get("execution"))
                result = {"day": day, "selected": selected}
            elif action == "gmail-next":
                address = payload.get("address")
                job = await asyncio.to_thread(GmailReviews(queue).next_job, address) if address else None
                result = {"job": job}
            elif action == "gmail-sent":
                await asyncio.to_thread(GmailReviews(queue).record_sent,
                                        payload.get("address"), payload.get("revision"),
                                        payload.get("thread"), payload.get("sent_message"))
                result = {"recorded": True}
            elif action == "gmail-check":
                decision = await asyncio.to_thread(GmailReviews(queue).check_replies,
                                                   payload.get("address"), payload.get("revision"),
                                                   payload.get("thread"), payload.get("messages"))
                if decision and not decision["completed"]:
                    await asyncio.to_thread(wake_review, decision["execution"], decision["resume_path"])
                result = {"submitted": decision is not None}
            elif action == "retry":
                executions = await asyncio.to_thread(queue.waiting_for_completion)
                results = await asyncio.gather(*(asyncio.to_thread(wake_review, *item) for item in executions))
                result = {"requested": len(executions), "woken": sum(results)}
            else:
                return JSONResponse({"error": "Unknown action"}, status_code=404)
    except ValueError:
        return JSONResponse({"error": "Invalid or already submitted review"}, status_code=400)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


def format_time(timestamp):
    if timestamp is None:
        return "아직 실행 전"
    return datetime.fromtimestamp(timestamp, TIMEZONE).strftime("%Y-%m-%d %H:%M:%S KST")


def render_card(card):
    card_id = card["id"]
    items = "".join(
        f'<li><a href="{escape(item["url"], quote=True)}" target="_blank" rel="noopener noreferrer">'
        f'{escape(item["title"])}</a><p>{escape(item["detail"])}</p></li>'
        for item in card["issues"]
    )
    if card["note"] is None:
        action = f"""
          <form method="post" action="/cards/{card_id}/close">
            <label for="note-{card_id}">조치 내용</label>
            <div class="actions">
              <input id="note-{card_id}" name="note" required maxlength="200" placeholder="예시 · 원문과 번역 자료를 대조했습니다.">
              <button type="submit">조치 완료</button>
            </div>
          </form>"""
        label, style = "확인 필요", "attention"
    else:
        action = f'<p class="note">조치 기록 · {escape(card["note"])}</p>'
        label, style = "조치 완료", "current"
    return f"""
      <article>
        <header><span class="pill {style}">{label}</span><time>{format_time(card["checked_at"])}</time></header>
        <ul>{items}</ul>{action}
      </article>"""


@mcp.custom_route("/", methods=["GET"])
async def inbox_page(request):
    status = await asyncio.to_thread(inbox().status, time())
    state = status["state"]
    label = {"current": "점검 실행 중", "stale": "점검 멈춤", "waiting": "첫 점검 대기"}[state]
    checked = status["count"]
    errors = status["errors"]
    return HTMLResponse(PAGE_TEMPLATE.substitute(
        state=state, label=label, last_check=format_time(status["checked_at"]),
        summary=f"원문 {checked}개 · 수집 성공 {checked - errors}개 · 오류 {errors}개",
        cards="".join(map(render_card, status["cards"])) or '<p class="empty">확인할 카드가 없습니다.</p>',
    ), headers={"Cache-Control": "no-store", "Referrer-Policy": "same-origin",
                "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
                                           "form-action 'self'; base-uri 'none'; frame-ancestors 'none'"})


@mcp.custom_route("/refresh.js", methods=["GET"])
async def refresh_script(request):
    return Response("""
      setInterval(() => {
        const inputs = [...document.querySelectorAll('input[name="note"]')];
        if (!inputs.some(input => input === document.activeElement || input.value)) location.reload();
      }, 30000);
    """, media_type="text/javascript")


@mcp.custom_route("/cards/{card_id:int}/close", methods=["POST"])
async def close_card(request):
    if request.headers.get("origin") != f"http://{request.headers['host']}":
        return JSONResponse({"error": "Unauthorized"}, status_code=403)
    try:
        fields = parse_qs((await read_body(request, 8192)).decode("utf-8"), max_num_fields=4)
        note = fields.get("note", [""])[0]
        await asyncio.to_thread(inbox().close, request.path_params["card_id"], note)
    except ValueError as error:
        return JSONResponse({"error": str(error)}, status_code=400)
    return RedirectResponse("/", status_code=303)


if __name__ == "__main__":
    # Fail at startup if the volume or the delivery key is missing.
    inbox()
    review_queue()
    if len(inbox_key()) < 32:
        raise ValueError("Inbox key is invalid")
    app = mcp.streamable_http_app()
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(HOSTS))
    uvicorn.run(app, host="0.0.0.0", port=PORT, access_log=False)
