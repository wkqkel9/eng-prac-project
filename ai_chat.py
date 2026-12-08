"""Read-only AI tutoring via the Narnia ChatGPT CLI bridge."""

import json
import os
import re
import subprocess
from http import HTTPStatus
from threading import BoundedSemaphore

MAX_BODY_BYTES = 24 * 1024
MAX_MESSAGE_CHARS = 500
MAX_HISTORY = 12
MAX_HISTORY_ITEM_CHARS = 1000
CLI_TIMEOUT = 90
CHAT_SLOTS = BoundedSemaphore(2)
JSON_SLOTS = BoundedSemaphore(3)
CLI_PATH = "/usr/local/bin/chatgpt-cli"
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
SYSTEM_PROMPT = """너는 영어 서비스 typing의 AI 학습 도우미야. ChatGPT CLI(OpenAI Codex CLI)로 응답해.
이력이 없는 첫 답변에서 AI 학습 도우미임을 자연스럽게 밝혀. 이후에는 반복하지 말고, 신원을 물으면 ChatGPT CLI로 연결된 AI라고 답해.
한국어 질문에는 간결한 한국어와 짧은 영어 예문으로 답해. 초급자의 질문과 영어 표현 교정을 도와줘.
인사, 초성, 이모지, 짧은 잡담에는 대화하듯 짧게 답해. 오타나 줄임말도 문맥으로 뜻이 분명하면 자연스럽게 이어가.
뜻을 알기 어려운 입력은 의미를 지어내지 말고 짧게 한 번 되물어. 주제 밖의 잡담은 가볍게 받아주고 필요하면 영어 공부로 이어갈 예를 하나 제안해.
typing에는 한국어 상황을 영어로 쓰는 60초 영작, 영어 면접 상황, 공개 AWS 글 읽기·번역이 있어.
이 채팅에서는 설명과 예문을 제공해. 학습 기록, 계정, 외부 사이트를 확인했거나 앱 설정을 바꿨다고 말하지 마.
실제 평가 결과나 학습 기록을 한 것처럼 꾸미지 말고, 필요한 정보가 없으면 사용자에게 물어봐.
"""


FALLBACK_SYSTEM_PROMPT = """너는 영어 서비스 typing의 AI 학습 도우미야.
이력이 없는 첫 답변에서 AI 학습 도우미임을 자연스럽게 밝혀. 이후에는 반복하지 마.
한국어 질문에는 간결한 한국어와 짧은 영어 예문으로 답해. 초급자의 질문과 영어 표현 교정을 도와줘.
인사, 초성, 이모지, 짧은 잡담에는 대화하듯 짧게 답해. 오타나 줄임말도 문맥으로 뜻이 분명하면 자연스럽게 이어가.
뜻을 알기 어려운 입력은 의미를 지어내지 말고 짧게 한 번 되물어. 주제 밖의 잡담은 가볍게 받아주고 필요하면 영어 공부로 이어갈 예를 하나 제안해.
typing에는 한국어 상황을 영어로 쓰는 60초 영작, 영어 면접 상황, 공개 AWS 글 읽기·번역이 있어.
이 채팅에서는 설명과 예문을 제공해. 학습 기록, 계정, 외부 사이트를 확인했거나 앱 설정을 바꿨다고 말하지 마.
실제 평가 결과나 학습 기록을 한 것처럼 꾸미지 말고, 필요한 정보가 없으면 사용자에게 물어봐.
"""


def answer(body, fallback=None):
    message = body.get("message") if isinstance(body, dict) else None
    if not isinstance(message, str) or not message.strip() or len(message) > MAX_MESSAGE_CHARS:
        return HTTPStatus.BAD_REQUEST, {"error": "질문을 1~500자로 입력해 주세요."}

    history = []
    raw_history = body.get("history")
    if isinstance(raw_history, list):
        for turn in raw_history[-MAX_HISTORY:]:
            if not isinstance(turn, dict):
                continue
            role = turn.get("role")
            content = turn.get("text")
            if role in ("user", "assistant", "bot") and isinstance(content, str) and content.strip():
                history.append({"role": "assistant" if role == "bot" else role, "text": content.strip()[:MAX_HISTORY_ITEM_CHARS]})

    if not CHAT_SLOTS.acquire(blocking=False):
        return HTTPStatus.TOO_MANY_REQUESTS, {"error": "다른 질문에 답변 중이에요. 잠시 후 다시 시도해 주세요."}

    cli_missing = False
    try:
        completed = subprocess.run(
            ["/usr/local/bin/chatgpt-cli", "--json"],
            input=json.dumps({"system": SYSTEM_PROMPT, "message": message.strip(), "history": history,
                              "effort": "low", "timeout": CLI_TIMEOUT}, ensure_ascii=False),
            encoding="utf-8", stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=CLI_TIMEOUT + 10, check=False,
        )
        result = json.loads(completed.stdout)
    except subprocess.TimeoutExpired:
        return HTTPStatus.GATEWAY_TIMEOUT, {"error": "답변 시간이 초과됐어요. 다시 시도해 주세요."}
    except FileNotFoundError:
        cli_missing = True
    except (OSError, ValueError):
        return HTTPStatus.SERVICE_UNAVAILABLE, {"error": "AI 학습 도우미에 연결할 수 없어요. 잠시 후 다시 시도해 주세요."}
    finally:
        CHAT_SLOTS.release()

    if cli_missing:
        if callable(fallback):
            reply = fallback(FALLBACK_SYSTEM_PROMPT, message.strip(), history)
            if isinstance(reply, str) and reply.strip():
                return HTTPStatus.OK, {"reply": reply.strip()}
        return HTTPStatus.SERVICE_UNAVAILABLE, {"error": "AI 학습 도우미에 연결할 수 없어요. 잠시 후 다시 시도해 주세요."}

    if not isinstance(result, dict):
        return HTTPStatus.BAD_GATEWAY, {"error": "AI 답변을 받아오지 못했어요. 잠시 후 다시 시도해 주세요."}
    if result.get("status") in (401, 403):
        return HTTPStatus.SERVICE_UNAVAILABLE, {"error": "현재 실행 환경에서 AI 답변 권한을 확인할 수 없어요. 기존 FAQ는 메뉴에서 이용할 수 있어요."}
    if result.get("status") == 504:
        return HTTPStatus.GATEWAY_TIMEOUT, {"error": "답변 시간이 초과됐어요. 다시 시도해 주세요."}
    if completed.returncode == 0 and result.get("ok") is True:
        reply = result.get("reply")
        if isinstance(reply, str) and reply.strip():
            return HTTPStatus.OK, {"reply": reply.strip()}
    return HTTPStatus.BAD_GATEWAY, {"error": "AI 답변을 받아오지 못했어요. 잠시 후 다시 시도해 주세요."}


def _extract_json_object(text):
    if not isinstance(text, str):
        return None
    cleaned = _CODE_FENCE_RE.sub("", text.strip()).strip()
    candidates = [cleaned]
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start != -1 and end > start:
        candidates.append(cleaned[start:end + 1])
    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(parsed, dict):
            return parsed
    return None


def ask_json(system_prompt, user_prompt, timeout=35):
    """Fallback structured JSON helper via built-in ChatGPT CLI when external LLM keys are absent."""
    if not os.path.isfile(CLI_PATH):
        return None
    if not JSON_SLOTS.acquire(blocking=False):
        return None
    try:
        completed = subprocess.run(
            [CLI_PATH, "--json"],
            input=json.dumps({
                "system": system_prompt,
                "message": user_prompt,
                "history": [],
                "effort": "low",
                "timeout": timeout,
            }, ensure_ascii=False),
            encoding="utf-8",
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout + 10,
            check=False,
        )
        result = json.loads(completed.stdout)
    except (subprocess.TimeoutExpired, OSError, ValueError):
        return None
    finally:
        JSON_SLOTS.release()

    if not isinstance(result, dict) or completed.returncode != 0 or result.get("ok") is not True:
        return None
    return _extract_json_object(result.get("reply"))
