from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher
import math
from pathlib import Path
import re
import os
from compare import cosine_similarity

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "grammar_guide.txt"
TOKEN_RE = re.compile(r"[0-9a-zA-Z가-힣]+")


@dataclass(frozen=True)
class SearchIndex:
    notes: tuple[str, ...]
    term_counts: tuple[Counter, ...]
    document_frequency: Counter
    average_length: float
    vectors: tuple = ()
    encoder: object = None
    backend: str = "lexical"


def load_notes(path=DATA_PATH):
    notes = []
    for raw_line in Path(path).read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line:
            notes.append(line)
    return notes


def _normalize(text):
    return " ".join(TOKEN_RE.findall(text.lower()))


def _terms(text):
    words = TOKEN_RE.findall(text.lower())
    terms = list(words)
    for word in words:
        if len(word) >= 2:
            terms.extend(f"c2:{word[index:index + 2]}" for index in range(len(word) - 1))
        if len(word) >= 3:
            terms.extend(f"c3:{word[index:index + 3]}" for index in range(len(word) - 2))
    return terms


MIN_EMBEDDING_MEMORY_BYTES = 1536 * 1024 * 1024


def _container_memory_limit_bytes():
    for path in (
        Path("/sys/fs/cgroup/memory.max"),
        Path("/sys/fs/cgroup/memory/memory.limit_in_bytes"),
    ):
        try:
            raw = path.read_text(encoding="utf-8").strip()
        except OSError:
            continue
        if not raw or raw == "max":
            continue
        try:
            value = int(raw)
        except ValueError:
            continue
        # Ignore sentinel "unlimited" values (~2^63) reported by cgroup v1.
        if 0 < value < (1 << 60):
            return value
    return None


def _default_backend():
    configured = os.getenv("SEARCH_BACKEND", "").strip()
    if configured:
        return configured
    limit = _container_memory_limit_bytes()
    if limit is not None and limit < MIN_EMBEDDING_MEMORY_BYTES:
        return "lexical"
    if os.getenv("RENDER", "").lower() == "true" and limit is None:
        return "lexical"
    return "embedding"


def prepare_index(path=DATA_PATH, backend=None, encoder=None):
    notes = load_notes(path)
    backend = backend or _default_backend()
    if backend not in ("embedding", "lexical"):
        raise ValueError("지원하지 않는 검색 방식입니다.")
    counts = tuple(Counter(_terms(note)) for note in notes)
    document_frequency = Counter()
    for item in counts:
        document_frequency.update(item.keys())
    average_length = sum(map(len, counts)) / len(counts) if counts else 0.0
    vectors = ()
    if backend == "embedding":
        if encoder is None:
            try:
                from embed import get_model
                encoder = get_model()
            except (ImportError, OSError, RuntimeError):
                backend = "lexical"
                encoder = None
        if backend == "embedding" and encoder is not None:
            try:
                vectors = tuple(encoder.encode(notes)) if notes else ()
            except (OSError, RuntimeError, ValueError):
                backend = "lexical"
                encoder = None
                vectors = ()
    return SearchIndex(tuple(notes), counts, document_frequency, average_length, vectors, encoder, backend)


def _bm25(query_terms, counts, document_frequency, document_count, average_length):
    if not query_terms or not counts or not average_length:
        return 0.0
    score = 0.0
    document_length = sum(counts.values())
    for term in set(query_terms):
        frequency = counts.get(term, 0)
        if not frequency:
            continue
        frequency_in_documents = document_frequency.get(term, 0)
        inverse_frequency = math.log(1 + (document_count - frequency_in_documents + 0.5) / (frequency_in_documents + 0.5))
        denominator = frequency + 1.5 * (1 - 0.75 + 0.75 * document_length / average_length)
        score += inverse_frequency * frequency * 2.5 / denominator
    return score


def search(question, index=None, top_k=3):
    if index is None:
        index = prepare_index()
    if index.backend == "embedding":
        vector = index.encoder.encode(question)
        # Dense meaning search plus a lexical boost preserves exact grammar names.
        query_terms = _terms(question)
        lexical = [_bm25(query_terms, counts, index.document_frequency, len(index.notes), index.average_length) for counts in index.term_counts]
        maximum = max(lexical, default=0)
        scored = []
        for note, item, word_score in zip(index.notes, index.vectors, lexical):
            cosine = max(-1.0, min(1.0, cosine_similarity(vector, item)))
            score = 0.5 * max(0.0, cosine) + 0.5 * word_score / maximum if maximum else cosine
            scored.append((score, note))
        scored.sort(key=lambda item: item[0], reverse=True)
        return scored[:max(0, top_k)]
    query_terms = _terms(question)
    normalized_question = _normalize(question)
    document_count = len(index.notes)
    raw = []
    for note, counts in zip(index.notes, index.term_counts):
        lexical = _bm25(
            query_terms,
            counts,
            index.document_frequency,
            document_count,
            index.average_length,
        )
        similarity = SequenceMatcher(None, normalized_question, _normalize(note)).ratio()
        raw.append((lexical, similarity, note))
    maximum_lexical = max((lexical for lexical, _, _ in raw), default=0.0)
    scored = []
    for lexical, similarity, note in raw:
        lexical_score = lexical / maximum_lexical if maximum_lexical else 0.0
        score = min(1.0, lexical_score * 0.9 + similarity * 0.1)
        scored.append((score, note))
    scored.sort(key=lambda item: item[0], reverse=True)
    return scored[:max(0, top_k)]


def build_rag_prompt(question, results):
    lines = ["아래 자료만 보고 답해 줘. 자료에 없는 내용은 없다고 말해 줘.", "", "[찾은 자료]"]
    for rank, (_, note) in enumerate(results, 1):
        lines.append(f"{rank}. {note}")
    lines.extend(["", f"질문: {question}"])
    return "\n".join(lines)


def run_search():
    index = prepare_index()
    print(f"문법 검색 ({index.backend})을 시작합니다. 끝내려면 '그만'을 입력하세요.")
    while True:
        question = input("질문: ").strip()
        if question == "그만":
            print("뜻으로 찾기를 마칩니다.")
            break
        if not question:
            continue
        results = search(question, index=index, top_k=3)
        print("\n[가까운 자료 3개]")
        for rank, (score, note) in enumerate(results, 1):
            print(f"{rank}위 ({score:.3f}) · {note}")
        print("\n--- AI에게 보낼 질문 ---")
        print(build_rag_prompt(question, results))
        print("------------------------\n")


if __name__ == "__main__":
    run_search()
