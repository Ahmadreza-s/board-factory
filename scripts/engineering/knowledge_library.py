"""Convert local source documents and retrieve traceable engineering excerpts."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import re
import subprocess
import sys
from importlib.metadata import version
from typing import Annotated, Literal
from zipfile import BadZipFile, ZipFile

from pydantic import Field

from common import ROOT

sys.path.insert(0, str(ROOT / "services/engineering"))
from board_engineering.models import Contract, Digest, PromptRequest, SourceDocument


SOURCE_BYTES = 16 * 1024 * 1024
CORPUS_BYTES = 4 * 1024 * 1024
CHUNK_CHARS = 20_000
MARKITDOWN_TYPES = {".txt", ".md", ".csv", ".html", ".htm", ".docx", ".pdf"}
DOCLING_TYPES = {".md", ".csv", ".html", ".htm", ".docx", ".pdf"}
TOKEN = re.compile(r"[\w/-]+")


class KnowledgeError(ValueError):
    pass


class Provenance(Contract):
    filename: str
    raw_sha256: Digest
    converted_sha256: Digest
    engine: Literal["markitdown", "docling"]
    engine_version: str
    page: Annotated[int, Field(gt=0)] | None
    start_line: Annotated[int, Field(gt=0)]


class Record(Contract):
    document: SourceDocument
    provenance: Provenance


class Corpus(Contract):
    schema_version: Literal[1] = 1
    records: list[Record] = Field(min_length=1, max_length=100)

    def checked(self):
        seen = set()
        for record in self.records:
            document = record.document
            if document.id in seen:
                raise KnowledgeError(f"Duplicate document ID: {document.id}")
            seen.add(document.id)
            if sha256(document.text.encode()) != record.provenance.converted_sha256:
                raise KnowledgeError(f"Converted text hash differs for {document.id}")
        return self


def sha256(data: bytes):
    return hashlib.sha256(data).hexdigest()


def read_local(path: Path, limit: int):
    if not path.is_file():
        raise KnowledgeError(f"Expected a local regular file: {path.name}")
    with path.open("rb") as stream:
        content = stream.read(limit + 1)
    if not content or len(content) > limit:
        raise KnowledgeError(f"{path.name} is empty or exceeds {limit:,} bytes")
    return content


def check_docx(data: bytes):
    with ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        if (
            len(members) > 4096
            or sum(entry.file_size for entry in members) > 32 * 1024 * 1024
        ):
            raise KnowledgeError("DOCX exceeds the expanded-file limits")
        if not {"[Content_Types].xml", "word/document.xml"} <= set(archive.namelist()):
            raise KnowledgeError("The archive does not contain a DOCX main document")


def markitdown_text(name, data):
    try:
        from markitdown import (
            FileConversionException,
            MarkItDown,
            StreamInfo,
            UnsupportedFormatException,
        )
    except ImportError:
        raise KnowledgeError("MarkItDown is unavailable in this environment") from None
    try:
        result = MarkItDown(enable_plugins=False).convert_stream(
            io.BytesIO(data),
            stream_info=StreamInfo(extension=Path(name).suffix.lower(), filename=name),
        )
    except (FileConversionException, UnsupportedFormatException):
        raise KnowledgeError(f"MarkItDown could not convert {name}") from None
    return [(None, result.markdown)]


def docling_text(name, data):
    try:
        from docling.datamodel.backend_options import (
            HTMLBackendOptions,
            MarkdownBackendOptions,
        )
        from docling.datamodel.base_models import (
            ConversionStatus,
            DocumentStream,
            InputFormat,
        )
        from docling.datamodel.pipeline_options import NativePdfPipelineOptions
        from docling.document_converter import (
            DocumentConverter,
            HTMLFormatOption,
            MarkdownFormatOption,
            NativePdfFormatOption,
        )
        from docling.exceptions import ConversionError
    except ImportError:
        raise KnowledgeError(
            "Docling with the native PDF pipeline is unavailable"
        ) from None
    converter = DocumentConverter(
        allowed_formats=[
            InputFormat.MD,
            InputFormat.CSV,
            InputFormat.HTML,
            InputFormat.DOCX,
            InputFormat.PDF,
        ],
        format_options={
            InputFormat.MD: MarkdownFormatOption(
                backend_options=MarkdownBackendOptions(
                    enable_remote_fetch=False, enable_local_fetch=False
                )
            ),
            InputFormat.HTML: HTMLFormatOption(
                backend_options=HTMLBackendOptions(
                    enable_remote_fetch=False, enable_local_fetch=False
                )
            ),
            InputFormat.PDF: NativePdfFormatOption(
                pipeline_options=NativePdfPipelineOptions(
                    enable_remote_services=False, parser_threads=2
                )
            ),
        },
    )
    try:
        result = converter.convert(
            DocumentStream(name=name, stream=io.BytesIO(data)), max_num_pages=40
        )
    except ConversionError:
        raise KnowledgeError(
            f"Docling could not convert {name} within its format and page limits"
        ) from None
    if result.status != ConversionStatus.SUCCESS:
        raise KnowledgeError(f"Docling did not completely convert {name}")
    document = result.document
    if Path(name).suffix.lower() == ".pdf":
        return [
            (page, document.export_to_markdown(page_no=page))
            for page in sorted(document.pages)
        ]
    return [(None, document.export_to_markdown())]


def chunks(text: str):
    start, size, lines = 1, 0, []
    for number, line in enumerate(text.splitlines(keepends=True), 1):
        if len(line) > CHUNK_CHARS:
            raise KnowledgeError("A converted line exceeds 20,000 characters")
        if size + len(line) > CHUNK_CHARS:
            yield start, "".join(lines)
            start, size, lines = number, 0, []
        size += len(line)
        lines.append(line)
    if lines:
        yield start, "".join(lines)


def convert(inputs: list[Path], engine: Literal["markitdown", "docling"]):
    if not 1 <= len(inputs) <= 10:
        raise KnowledgeError("Convert 1 to 10 local source files at a time")
    formats = MARKITDOWN_TYPES if engine == "markitdown" else DOCLING_TYPES
    converter = markitdown_text if engine == "markitdown" else docling_text
    records = []
    for path in inputs:
        suffix = path.suffix.lower()
        if suffix not in formats:
            raise KnowledgeError(
                f"{engine} does not accept {suffix or 'files without an extension'}"
            )
        data = read_local(path, SOURCE_BYTES)
        if suffix == ".docx":
            check_docx(data)
        elif suffix != ".pdf":
            data.decode("utf-8-sig")
            if b"\x00" in data:
                raise KnowledgeError(f"{path.name} contains binary data")
        raw_hash = sha256(data)
        title = " ".join(path.name.split())[:180]
        converted = converter(path.name, data)
        package_version = version(
            "docling-slim" if engine == "docling" else "markitdown"
        )
        file_records = []
        for page, page_text in converted:
            for start, excerpt in chunks(page_text):
                if not excerpt.replace("<!-- image -->", "").strip():
                    continue
                identifier = f"doc-{raw_hash[:20]}-p{page or 0}-l{start}"
                locator = f" (page {page})" if page else ""
                if start > 1:
                    locator += f" (line {start})"
                file_records.append(
                    Record(
                        document=SourceDocument(
                            id=identifier, title=(title + locator)[:200], text=excerpt
                        ),
                        provenance=Provenance(
                            filename=path.name,
                            raw_sha256=raw_hash,
                            converted_sha256=sha256(excerpt.encode()),
                            engine=engine,
                            engine_version=package_version,
                            page=page,
                            start_line=start,
                        ),
                    )
                )
        if not file_records:
            raise KnowledgeError(f"No extractable text was found in {path.name}")
        records.extend(file_records)
    return Corpus(records=records).checked()


def lexical_scores(query, lines):
    terms = set(TOKEN.findall(query.casefold()))
    return [
        (len(terms & set(TOKEN.findall(line.casefold()))), index)
        for index, line in enumerate(lines)
    ]


def semantic_scores(query, lines, model_dir, limit):
    if model_dir is None or not model_dir.is_dir():
        raise KnowledgeError(
            "A trusted local SentenceTransformers model directory is required"
        )
    if not (model_dir / "modules.json").is_file() or not list(
        model_dir.glob("*.safetensors")
    ):
        raise KnowledgeError(
            "The local model needs modules.json and safetensors weights"
        )
    if len(lines) > 1000:
        raise KnowledgeError(
            "Semantic ranking is limited to 1,000 nonempty lines. Select a source ID."
        )
    try:
        response = subprocess.run(
            [
                sys.executable,
                Path(__file__).with_name("knowledge_semantic.py"),
                model_dir.resolve(),
            ],
            input=json.dumps(
                {"query": query, "lines": lines, "limit": min(limit, len(lines))}
            ),
            text=True,
            capture_output=True,
            timeout=90,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise KnowledgeError(
            "The semantic ranking worker exceeded its 90-second limit"
        ) from None
    except OSError:
        raise KnowledgeError("The semantic ranking worker could not start") from None
    if response.returncode:
        if response.returncode < 0:
            raise KnowledgeError(
                f"The semantic ranking worker stopped on signal {-response.returncode}"
            )
        raise KnowledgeError(
            "SentenceTransformers or FAISS could not load the local model"
        )
    try:
        scores = json.loads(response.stdout)
        expected = min(limit, len(lines))
        valid = (
            isinstance(scores, list)
            and len(scores) == expected
            and all(
                isinstance(row, list)
                and len(row) == 2
                and type(row[0]) in (int, float)
                and math.isfinite(row[0])
                and type(row[1]) is int
                and 0 <= row[1] < len(lines)
                for row in scores
            )
            and len({index for _, index in scores}) == expected
        )
    except (ValueError, OverflowError):
        valid = False
    if not valid:
        raise KnowledgeError("The semantic ranking worker returned invalid results")
    return scores


def search(corpus, query, mode, limit, source_id=None, model_dir=None):
    query = query.strip()
    if not query or len(query) > 250 or not 1 <= limit <= 25:
        raise KnowledgeError(
            "Use a nonempty query of at most 250 characters and a limit of 1–25"
        )
    selected = [
        record
        for record in corpus.records
        if source_id is None or record.document.id == source_id
    ]
    if not selected:
        raise KnowledgeError(f"Unknown source ID: {source_id}")
    locations = [
        (record, line_number, snippet)
        for record in selected
        for line_number, line in enumerate(
            record.document.text.splitlines(), record.provenance.start_line
        )
        if (snippet := line.strip())
    ]
    lines = [text for _, _, text in locations]
    exact_match = re.compile(rf"(?<![\w/-]){re.escape(query)}(?![\w/-])", re.IGNORECASE)
    exact = [index for index, line in enumerate(lines) if exact_match.search(line)]
    exact_ids = set(exact)
    ranked = [(index, "exact", None) for index in exact]
    fallback = None
    requested_mode = mode
    if len(exact) >= limit or not lines:
        mode = "exact"
    if mode == "semantic" and len(exact) < limit and lines:
        try:
            scored = semantic_scores(query, lines, model_dir, limit + len(exact))
            ranked.extend(
                (index, "semantic", score)
                for score, index in scored
                if index not in exact_ids
            )
        except KnowledgeError as error:
            mode, fallback = "lexical", str(error)
    if mode == "lexical" and len(exact) < limit:
        scores = sorted(
            lexical_scores(query, lines), key=lambda entry: (-entry[0], entry[1])
        )
        ranked.extend(
            (index, "lexical", score)
            for score, index in scores
            if score and index not in exact_ids
        )
    hits = []
    for index, method, score in ranked[:limit]:
        record, line, excerpt = locations[index]
        hits.append(
            {
                "source_id": record.document.id,
                "provenance": record.provenance.model_dump(mode="json"),
                "markdown_line": line,
                "excerpt": excerpt,
                "match": method,
                "score": score,
            }
        )
    return {
        "status": "succeeded",
        "requested_ranking": requested_mode,
        "ranking": mode,
        "fallback_reason": fallback,
        "scope": "Source discovery only. Electrical compatibility requires a separate check.",
        "hits": hits,
    }


def prepare_prompt(corpus, brief, source_ids):
    by_id = {record.document.id: record.document for record in corpus.records}
    missing = set(source_ids) - by_id.keys()
    if missing:
        raise KnowledgeError(f"Unknown source IDs: {', '.join(sorted(missing))}")
    return PromptRequest(prompt=brief, documents=[by_id[key] for key in source_ids])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    convert_command = commands.add_parser("convert")
    convert_command.add_argument("input", nargs="+", type=Path)
    convert_command.add_argument(
        "--engine", choices=("markitdown", "docling"), required=True
    )
    convert_command.add_argument("--output", type=Path, required=True)
    search_command = commands.add_parser("search")
    search_command.add_argument("corpus", type=Path)
    search_command.add_argument("query")
    search_command.add_argument(
        "--mode", choices=("exact", "lexical", "semantic"), default="exact"
    )
    search_command.add_argument("--limit", type=int, default=5)
    search_command.add_argument("--source-id")
    search_command.add_argument("--model-dir", type=Path)
    prompt_command = commands.add_parser("prompt")
    prompt_command.add_argument("corpus", type=Path)
    prompt_command.add_argument("brief")
    prompt_command.add_argument("--source-id", required=True, action="append")
    prompt_command.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "convert":
            payload = convert(args.input, args.engine).model_dump(mode="json")
        else:
            corpus = Corpus.model_validate_json(
                read_local(args.corpus, CORPUS_BYTES)
            ).checked()
            if args.command == "search":
                print(
                    json.dumps(
                        search(
                            corpus,
                            args.query,
                            args.mode,
                            args.limit,
                            args.source_id,
                            args.model_dir,
                        ),
                        ensure_ascii=False,
                        indent=2,
                    )
                )
                return 0
            payload = prepare_prompt(corpus, args.brief, args.source_id).model_dump(
                mode="json"
            )
        content = (
            json.dumps(payload, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
        )
        if len(content.encode()) > CORPUS_BYTES:
            raise KnowledgeError("Converted output exceeds the corpus size limit")
        with args.output.open("x", encoding="utf-8") as destination:
            destination.write(content)
    except (OSError, ValueError, RuntimeError, BadZipFile) as error:
        parser.exit(2, f"{error}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
