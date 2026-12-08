import tempfile
import unittest
from pathlib import Path

import search


class SearchTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "grammar.txt"
        self.path.write_text(
            "현재 시제는 반복되는 습관을 나타냅니다.\n"
            "미래 시제는 앞으로 일어날 일을 나타냅니다.\n"
            "현재 완료는 과거부터 지금까지 이어지는 일을 나타냅니다.\n",
            encoding="utf-8",
        )
        self.index = search.prepare_index(self.path, backend="lexical")

    def tearDown(self):
        self.temp.cleanup()

    def test_korean_meaning_search(self):
        results = search.search("반복하는 습관", self.index)
        self.assertIn("현재 시제", results[0][1])
        self.assertGreater(results[0][0], results[1][0])

    def test_result_count_and_bounds(self):
        results = search.search("앞으로 일어날 일", self.index, top_k=2)
        self.assertEqual(2, len(results))
        self.assertTrue(all(0 <= score <= 1 for score, _ in results))

    def test_embedding_ranks_by_cosine_not_shared_words(self):
        class Encoder:
            def encode(self, text):
                if isinstance(text, list):
                    return [[0, 1], [1, 0], [-1, 0]]
                return [1, 0]
        index = search.prepare_index(self.path, encoder=Encoder(), backend="embedding")
        results = search.search("내일은 어떤 일이 생길까", index, top_k=2)
        self.assertIn("미래", results[0][1])
        self.assertEqual(1, results[0][0])

    def test_missing_embedding_dependency_falls_back_to_lexical(self):
        from unittest.mock import patch

        with patch("embed.get_model", side_effect=ImportError("No module named 'sentence_transformers'")):
            index = search.prepare_index(self.path, backend="embedding")
        self.assertEqual("lexical", index.backend)
        results = search.search("반복하는 습관", index, top_k=2)
        self.assertEqual(2, len(results))
        self.assertIn("현재 시제", results[0][1])

    def test_low_memory_container_defaults_to_lexical_without_loading_model(self):
        from unittest.mock import patch

        with patch.dict("os.environ", {}, clear=True), \
             patch("search._container_memory_limit_bytes", return_value=512 * 1024 * 1024), \
             patch("embed.get_model", side_effect=AssertionError("must not load embedding model on 512MB container")):
            index = search.prepare_index(self.path)
        self.assertEqual("lexical", index.backend)
        results = search.search("반복하는 습관", index, top_k=2)
        self.assertIn("현재 시제", results[0][1])


if __name__ == "__main__":
    unittest.main()
