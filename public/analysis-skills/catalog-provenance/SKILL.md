---
name: catalog-provenance
description: Extract source-backed limits and variants from product catalogs and identify the evidence needed for independent circuit design.
---

# Catalog evidence extraction

## Inputs

- Catalog pages with revision and page numbers
- Selected product family and variant

## Procedure

1. Preserve the label, exact value, unit and source page of each requirement. Keep different model columns aligned.
2. Classify every architectural statement as observed, calculated, assumed or unknown. Check numeric claims against the unmodified source text.
3. Map each unknown that affects a board decision to a document, simulation or physical measurement that could resolve it.

## Expected evidence

A requirements ledger with source excerpts, variant coverage and unresolved engineering decisions.

## Interpretation

A product rating does not identify its component values or PCB netlist.

## Sources

- [Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2)
