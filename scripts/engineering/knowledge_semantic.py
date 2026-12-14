"""Isolated local CPU inference for knowledge_library.py."""

import json
import os
from pathlib import Path
import sys


def main():
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"

    # Load Torch's native libraries before Faiss on Apple Silicon.
    import torch
    from sentence_transformers import SentenceTransformer
    import faiss
    import numpy as np

    torch.set_num_threads(2)
    faiss.omp_set_num_threads(2)
    model_dir = Path(sys.argv[1])
    payload = json.load(sys.stdin)
    lines = payload["lines"]
    model = SentenceTransformer(
        model_dir,
        device="cpu",
        local_files_only=True,
        trust_remote_code=False,
        model_kwargs={"use_safetensors": True},
    )
    vectors = np.ascontiguousarray(
        model.encode(
            [payload["query"], *lines],
            normalize_embeddings=True,
            show_progress_bar=False,
        ),
        dtype=np.float32,
    )
    if (
        vectors.ndim != 2
        or vectors.shape[0] != len(lines) + 1
        or not np.isfinite(vectors).all()
    ):
        raise ValueError("The local model returned invalid embeddings")

    index = faiss.IndexFlatIP(vectors.shape[1])
    index.add(vectors[1:])
    scores, matches = index.search(vectors[:1], payload["limit"])
    print(
        json.dumps(list(zip(map(float, scores[0]), map(int, matches[0]), strict=True)))
    )


if __name__ == "__main__":
    main()
