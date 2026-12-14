# Local engineering document knowledge

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

The knowledge command reads operator-selected local sources, converts text with MarkItDown or Docling, and retrieves excerpts with file, page, or converted line provenance. It runs outside the engineering API. Use reviewed excerpts as source documents for the existing intake and agent planner.

## Install

Create a separate local Python environment so the optional conversion and model packages do not change the engineering service dependencies.

```sh
python3.12 -m venv .tools/knowledge-venv
.tools/knowledge-venv/bin/python -m pip install -r services/engineering/requirements-knowledge.txt
```

## Convert and find evidence

```sh
.tools/knowledge-venv/bin/python scripts/engineering/knowledge_library.py convert \
  --engine docling --output source-index.json controller-datasheet.pdf requirements.docx
.tools/knowledge-venv/bin/python scripts/engineering/knowledge_library.py search \
  source-index.json 'STM32F030K6T6TR'
```

MarkItDown accepts UTF-8 text, Markdown, HTML, CSV, DOCX and text-layer PDF. It converts supplied byte streams with plugins and cloud features disabled. Docling uses local structured parsers for Markdown, HTML, CSV and DOCX and a model-free PDF text parser. PDF results from Docling retain the source page number. MarkItDown PDF results retain converted line references. Scanned documents require a separate OCR workflow. Review extracted technical values against the original page before using them. [MarkItDown conversion boundaries](https://github.com/microsoft/markitdown) · [Docling native PDF pipeline](https://docling-project.github.io/docling/reference/pipeline_options/#nativepdfpipelineoptions)

Each record contains text compatible with the project's `SourceDocument` contract, a stable source ID, the source SHA-256, the converted excerpt SHA-256, and the engine version. Retrieval rejects changed excerpt bytes. The original source SHA-256 identifies the input used for conversion. Line numbers for a paginated source refer to that page's Markdown output.

Exact case-insensitive lookup is the default and distinguishes complete part identifiers. Use `--mode lexical` to rank by shared terms, or use `--source-id` to restrict the search to one source record.

## Optional semantic retrieval

```sh
.tools/knowledge-venv/bin/python scripts/engineering/knowledge_library.py search \
  source-index.json 'regulator operating range' --mode semantic \
  --model-dir /path/to/trusted-sentence-transformer
```

The semantic engine loads a trusted local SentenceTransformers checkpoint on CPU and ranks results using FAISS inner product on normalized embeddings. The checkpoint must contain `modules.json` and safetensors weights. Model downloading and remote code are disabled during retrieval. Existing exact hits keep first priority. A separate bounded process isolates the native inference libraries. Missing packages, unavailable models, timeouts, and process failures produce a labeled lexical fallback. Retrieval serves source discovery. Validate part, pin, package, and electrical compatibility using the original evidence. [SentenceTransformers local loader](https://sbert.net/docs/package_reference/sentence_transformer/model.html) · [FAISS inner-product indexing](https://github.com/facebookresearch/faiss/wiki/Faiss-indexes)

## Export selected sources for engineering intake

Select one to five source IDs from the search results and supply a brief.

```sh
.tools/knowledge-venv/bin/python scripts/engineering/knowledge_library.py prompt \
  source-index.json 'Design an STM32F030K6 sensor board' \
  --source-id doc-id-from-search --output prompt-request.json
```

The output validates against `PromptRequest` and can be sent to the intake or agent planning endpoint. Source text stays untrusted. Review the listed requirements and design changes through the normal approval workflow.

## Fixture verification

```sh
.tools/knowledge-venv/bin/python -m unittest discover -s scripts/engineering -p knowledge_test.py
```

Set `BOARD_FACTORY_KNOWLEDGE_TEST_MODEL` to a trusted local checkpoint to include an optional end-to-end semantic retrieval test. The tests block Python socket connections during optional conversion and semantic inference.
