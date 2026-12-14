import importlib.util
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from knowledge_library import (
    Corpus,
    KnowledgeError,
    Provenance,
    Record,
    SourceDocument,
    chunks,
    convert,
    prepare_prompt,
    search,
    sha256,
)


def fixture_corpus():
    data = "MCP1700T-3302E/TT is the specified regulator.\nA nominal capacitor supports the supply.\n"
    return Corpus(
        records=[
            Record(
                document=SourceDocument(
                    id="spec", title="Fixture datasheet", text=data
                ),
                provenance=Provenance(
                    filename="fixture.pdf",
                    raw_sha256="a" * 64,
                    converted_sha256=sha256(data.encode()),
                    engine="docling",
                    engine_version="fixture",
                    page=7,
                    start_line=2,
                ),
            )
        ]
    )


def pdf_fixture():
    def content(message):
        body = b"BT /F1 14 Tf 50 700 Td (" + message + b") Tj ET"
        return f"<< /Length {len(body)} >>\nstream\n".encode() + body + b"\nendstream"

    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        content(b"ACTUAL FIRST PAGE: STM32F030K6T6TR"),
        content(b"ACTUAL SECOND PAGE: MCP1700T-3302E/TT"),
    ]
    pdf, offsets = b"%PDF-1.4\n", []
    for index, value in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f"{index} 0 obj\n".encode() + value + b"\nendobj\n"
    reference = len(pdf)
    pdf += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    pdf += "".join(f"{offset:010d} 00000 n \n" for offset in offsets).encode()
    pdf += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{reference}\n%%EOF\n".encode()
    return pdf


class KnowledgeTests(unittest.TestCase):
    def test_exact_mpn_and_source_page_and_line(self):
        corpus = fixture_corpus().checked()
        result = search(corpus, "mcp1700t-3302e/tt", "exact", 5)
        (hit,) = result["hits"]
        self.assertEqual(
            (hit["source_id"], hit["provenance"]["page"], hit["markdown_line"]),
            ("spec", 7, 2),
        )
        self.assertEqual(hit["match"], "exact")
        self.assertEqual(search(corpus, "MCP1700T", "exact", 5)["hits"], [])

    def test_offline_fallback_reports_its_formula_and_returns_lexical_hits(self):
        result = search(fixture_corpus(), "capacitor board", "semantic", 3)
        self.assertEqual(result["requested_ranking"], "semantic")
        self.assertEqual(result["ranking"], "lexical")
        self.assertIn("trusted local", result["fallback_reason"])
        (hit,) = result["hits"]
        self.assertEqual(hit["match"], "lexical")
        self.assertEqual(hit["markdown_line"], 3)

    def test_native_semantic_worker_signal_falls_back_to_lexical(self):
        with TemporaryDirectory() as folder:
            model = Path(folder)
            (model / "modules.json").write_text("[]")
            (model / "fixture.safetensors").touch()
            failed = subprocess.CompletedProcess(
                args=[], returncode=-11, stdout="", stderr=""
            )
            with patch("knowledge_library.subprocess.run", return_value=failed):
                result = search(
                    fixture_corpus(), "capacitor board", "semantic", 3, model_dir=model
                )
        self.assertIn("signal 11", result["fallback_reason"])
        self.assertEqual(result["ranking"], "lexical")
        self.assertEqual(result["hits"][0]["markdown_line"], 3)

    def test_prompt_export_explicit_source_and_tamper_detection(self):
        corpus = fixture_corpus().checked()
        prompt = prepare_prompt(corpus, "Analyze a low-voltage sensor board", ["spec"])
        self.assertEqual(prompt.documents[0], corpus.records[0].document)
        with self.assertRaisesRegex(KnowledgeError, "Unknown source"):
            prepare_prompt(corpus, "Analyze a PCB", ["other"])
        corpus.records[0].document.text = "changed"
        with self.assertRaisesRegex(KnowledgeError, "hash differs"):
            corpus.checked()

    def test_line_offsets_preserve_boundaries(self):
        first = "a" * 15_000 + "\n"
        second = "b" * 15_000 + "\n"
        self.assertEqual(list(chunks(first + second)), [(1, first), (2, second)])
        with self.assertRaises(KnowledgeError):
            list(chunks("a" * 25_001))

    @unittest.skipUnless(importlib.util.find_spec("markitdown"), "optional MarkItDown")
    def test_actual_markitdown_converts_html_and_pdf_locally(self):
        with TemporaryDirectory() as folder:
            html = Path(folder) / "brief.html"
            html.write_text("<h1>Engineering brief</h1><p>STM32F030K6T6TR</p>")
            pdf = Path(folder) / "datasheet.pdf"
            pdf.write_bytes(pdf_fixture())
            with patch(
                "socket.socket.connect",
                side_effect=AssertionError("network connection"),
            ):
                corpus = convert([html, pdf], "markitdown")
        self.assertIn("Engineering brief", corpus.records[0].document.text)
        self.assertIn("MCP1700T-3302E/TT", corpus.records[1].document.text)
        self.assertIsNone(corpus.records[1].provenance.page)

    @unittest.skipUnless(importlib.util.find_spec("docling"), "optional Docling")
    def test_actual_docling_native_pdf_retains_distinct_page_provenance(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "datasheet.pdf"
            source = pdf_fixture()
            path.write_bytes(source)
            with patch(
                "socket.socket.connect",
                side_effect=AssertionError("network connection"),
            ):
                corpus = convert([path], "docling")
        self.assertEqual([item.provenance.page for item in corpus.records], [1, 2])
        self.assertTrue(
            all(item.provenance.raw_sha256 == sha256(source) for item in corpus.records)
        )
        self.assertIn("STM32F030K6T6TR", corpus.records[0].document.text)
        self.assertIn("MCP1700T-3302E/TT", corpus.records[1].document.text)
        result = search(corpus, "MCP1700T-3302E/TT", "exact", 5)
        self.assertEqual(result["hits"][0]["provenance"]["page"], 2)

    @unittest.skipUnless(
        all(
            importlib.util.find_spec(name) for name in ("docling", "docx", "markitdown")
        ),
        "optional DOCX converters",
    )
    def test_both_converters_retain_a_local_docx_table(self):
        from docx import Document

        with TemporaryDirectory() as folder:
            path = Path(folder) / "parts.docx"
            document = Document()
            document.add_heading("Part evidence")
            table = document.add_table(rows=2, cols=2)
            table.cell(0, 0).text = "Part"
            table.cell(0, 1).text = "Function"
            table.cell(1, 0).text = "MCP1700T-3302E/TT"
            table.cell(1, 1).text = "Regulator"
            document.save(path)
            for engine in ("docling", "markitdown"):
                with patch(
                    "socket.socket.connect",
                    side_effect=AssertionError("network connection"),
                ):
                    corpus = convert([path], engine)
                (hit,) = search(corpus, "MCP1700T-3302E/TT", "exact", 5)["hits"]
                self.assertIn("Regulator", hit["excerpt"])

    @unittest.skipUnless(
        os.environ.get("BOARD_FACTORY_KNOWLEDGE_TEST_MODEL"),
        "optional local checkpoint",
    )
    def test_actual_sentence_transformers_and_faiss_rank_local_evidence(self):
        model = Path(os.environ["BOARD_FACTORY_KNOWLEDGE_TEST_MODEL"])
        with TemporaryDirectory() as folder:
            (Path(folder) / "sitecustomize.py").write_text(
                "import socket\n"
                "def deny(*args, **kwargs):\n"
                "    raise AssertionError('network connection')\n"
                "socket.socket.connect = deny\n"
                "socket.socket.connect_ex = deny\n"
            )
            with patch.dict(os.environ, {"PYTHONPATH": folder}):
                result = search(
                    fixture_corpus(),
                    "capacitor for the power supply",
                    "semantic",
                    2,
                    model_dir=model,
                )
        self.assertEqual(result["ranking"], "semantic")
        self.assertIsNone(result["fallback_reason"])
        self.assertEqual(len(result["hits"]), 2)
        self.assertTrue(all(item["match"] == "semantic" for item in result["hits"]))
        self.assertGreaterEqual(result["hits"][0]["score"], result["hits"][1]["score"])


if __name__ == "__main__":
    unittest.main()
