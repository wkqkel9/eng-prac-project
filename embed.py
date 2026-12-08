import argparse
import os
from pathlib import Path

from settings import EMBED_MODEL, MODEL_FOLDER

ROOT = Path(__file__).resolve().parent
_MODEL = None


def _local_snapshot_dir(cache_dir):
    repo_dir = cache_dir / f"models--{EMBED_MODEL.replace('/', '--')}" / "snapshots"
    if not repo_dir.exists():
        return None
    snapshots = sorted(
        (p for p in repo_dir.iterdir() if p.is_dir()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return snapshots[0] if snapshots else None


class _TransformersEncoder:
    """Mean-pooling encoder using local HuggingFace snapshot when sentence-transformers is absent."""

    def __init__(self, model_dir):
        os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
        os.environ.setdefault("OMP_NUM_THREADS", "1")
        import torch
        from transformers import AutoModel, AutoTokenizer

        try:
            torch.set_num_threads(1)
        except RuntimeError:
            pass
        self._torch = torch
        self._tokenizer = AutoTokenizer.from_pretrained(str(model_dir), local_files_only=True)
        self._model = AutoModel.from_pretrained(str(model_dir), local_files_only=True)
        self._model.eval()

    def encode(self, text):
        torch = self._torch
        single = isinstance(text, str)
        batch = [text] if single else list(text)
        if not batch:
            return []
        encoded = self._tokenizer(batch, padding=True, truncation=True, max_length=256, return_tensors="pt")
        with torch.no_grad():
            output = self._model(**encoded)
            mask = encoded["attention_mask"].unsqueeze(-1).expand(output.last_hidden_state.size()).float()
            pooled = (output.last_hidden_state * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            vectors = pooled.cpu().tolist()
        return vectors[0] if single else vectors


def get_model(download=False):
    global _MODEL
    if _MODEL is not None:
        return _MODEL

    cache_dir = ROOT / MODEL_FOLDER
    cache_dir.mkdir(parents=True, exist_ok=True)

    if not download:
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    else:
        os.environ.pop("HF_HUB_OFFLINE", None)
        os.environ.pop("TRANSFORMERS_OFFLINE", None)

    snapshot = None if download else _local_snapshot_dir(cache_dir)
    try:
        from sentence_transformers import SentenceTransformer
    except ImportError:
        if snapshot is not None:
            _MODEL = _TransformersEncoder(snapshot)
            return _MODEL
        raise

    if snapshot is not None:
        _MODEL = SentenceTransformer(str(snapshot), local_files_only=True)
    else:
        _MODEL = SentenceTransformer(
            EMBED_MODEL,
            cache_folder=str(cache_dir),
            local_files_only=not download,
        )
    return _MODEL


def embed(text):
    return get_model(download=False).encode(text)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="로컬 임베딩 모델 실행 및 준비")
    parser.add_argument(
        "--download",
        action="store_true",
        help="models 폴더에 임베딩 모델을 내려받습니다.",
    )
    args = parser.parse_args()

    sample = "나는 떡볶이를 좋아해"
    model = get_model(download=args.download)
    vector = model.encode(sample)
    print(f"문장: {sample}")
    print(f"벡터 길이: {len(vector)}")
    print(f"앞 5개 값: {vector[:5]}")
