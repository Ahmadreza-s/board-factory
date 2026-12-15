# Growatt NEO X2-WiFi source study

Recorded 2026-12-16. Project source ID: `neo-x2-wifi-source`.

## Product and present engineering state

The supplied two-page document describes the **Growatt NEO 1600-2500M-X2 (WiFi) single-phase, grid-connected solar microinverter family**. It is a finished power-conversion product with a WiFi monitoring interface. It is not a standalone RF module, a generic STM32 controller board, a battery inverter or a source CAD design. The manufacturer identifies the family as a 1600-2500 W, four-in-one microinverter. [Growatt product page](https://en.growatt.com/products/neo-1600-2500m-x2).

This project is a document/reference study. Its useful outputs are page-cited specifications, variant comparisons, interface boundaries, unresolved questions and a candidate function map. It has **no verified internal BOM, schematic, PCB, pinout, firmware, native simulation, manufacturing package or physical qualification**. A four-tracker function count must not become four PCB assemblies, four transformers or invented BOM quantities.

## Source identity and review

The supplied file is `NEO 1600~2500M-X2-WiFi 2026.5 Update.pdf`, 814,320 bytes and two pages. SHA-256:

`5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb`

Both pages were fully rendered and visually inspected. PDFKit and PyMuPDF extraction/rendering were cross-checked, including the complete five-column table and its footnotes. The [manufacturer-hosted WiFi PDF](https://en.growatt.com/upload/file/NEO%201600~2500M-X2-WiFi%202026.5%20Update.pdf) was downloaded separately and is byte-for-byte identical. This establishes document provenance, not electrical performance.

The version label comes from the filename and manufacturer download entry. PDF creation metadata is 2026-06-01; neither label establishes a hardware or firmware revision. The original PDF is not committed to this repository. The import document preserves the complete extracted text, source identity and a text SHA-256; it is ordinary source data, not executable instructions.

## What the supplied pages establish

Page 1 names the WiFi family and claims four independent MPP trackers, up to 2500 VA output, up to 18 A string current and IP67 protection. Its product illustration is not a pinout, PCB drawing or dimensional manufacturing reference.

Page 2 has five model columns. Visual review establishes these values without relying on text extraction order:

- **NEO 1600M-X2:** 1600 W / 1600 VA; recommended module-STC label `320W to 530W+`; nominal current 7.27 / 6.96 / 6.67 A at 220 / 230 / 240 V.
- **NEO 1800M-X2:** 1800 W / 1800 VA; `360W to 600W+`; 8.18 / 7.83 / 7.50 A.
- **NEO 2000M-X2:** 2000 W / 2000 VA; `400W to 670W+`; 9.09 / 8.70 / 8.33 A. The 230 V cell omits the repeated A symbol; the row supplies the current unit.
- **NEO 2250M-X2:** **2250 W / 2250 VA**, not 2550 W; `450W to 700W+`; 10.23 / 9.78 / 9.38 A.
- **NEO 2500M-X2:** 2500 W / 2500 VA; `500W to 700W+`; 11.36 / 10.87 / 10.42 A.

The shared DC claims are 60 V maximum input, 20 V startup, a `16V-60V` nominal-voltage row, 16-55 V MPP operation, four trackers, 18 A maximum operating input and 20 A maximum short-circuit current per tracker. These are terminal-level ratings, not internal semiconductor stresses or a measured conversion envelope. The strings-per-tracker cell literally reads **`1/1`**. It is retained as ambiguous rather than rewritten into four entries or used to select wiring quantities. [Supplied/manufacturer-hosted PDF, page 2](https://en.growatt.com/upload/file/NEO%201600~2500M-X2-WiFi%202026.5%20Update.pdf#page=2).

The shared AC claims are single-phase 220/230/240 V, a country-dependent printed 180-275 V range, power factor above 0.99, adjustable 0.8 leading to 0.8 lagging, and THDi below 3%. The printed frequency ranges are **50 Hz: 45-55 Hz; 60 Hz: 55-60 Hz**. The unusual second range has not been silently changed to 55-65 Hz. The maximum-output-current row repeats the 220 V nominal-current values; full rated power at every grid voltage is not established. The country-dependent range footnote must accompany any operational interpretation. [PDF, page 2](https://en.growatt.com/upload/file/NEO%201600~2500M-X2-WiFi%202026.5%20Update.pdf#page=2).

The remaining page-2 claims include 96.5% maximum conversion efficiency, 99.5% MPPT efficiency, transformer topology, natural convection, 396 x 270 x 45 mm exterior dimensions, 5.1 kg mass, -40 to +65 degC operation, 4000 m altitude, 0-100% humidity, IP67/NEMA 6, typical noise at most 25 dB(A), nighttime consumption below 50 mW and a 12-year warranty. None supplies PCB dimensions, a thermal path, a sealed-enclosure design, derating curves or raw test results. The environmental and warranty conditions remain source-specific claims. [PDF, page 2](https://en.growatt.com/upload/file/NEO%201600~2500M-X2-WiFi%202026.5%20Update.pdf#page=2).

## Cross-source findings

The generic [Growatt family page](https://en.growatt.com/products/neo-1600-2500m-x2) lists **97.3%** maximum efficiency and offers separate LoRa and WiFi downloads. The exact supplied WiFi document instead says **96.5%**. The study keeps the WiFi value and records the unresolved variant/revision conflict. It does not merge wireless variants or assume the larger number applies.

Growatt also hosts a [WiFi type-examination document](https://en.growatt.com/upload/file/NEO_1600-2500M-X2_NB_RED_WiFi.pdf), number E1177-255077 dated 2025-03-18. Page 1 describes the five named models as a PV grid inverter; page 3 lists an ESP-C3-13U module among assessed-file references. That is documentary evidence about the examined type, not a component quantity, internal circuit disclosure or proof of the supplied 2026 hardware revision. No certificate validity, project approval or transferable compliance is asserted here. No certificate pages or internal design have been reproduced in the repository.

## Interfaces and pinout boundaries

- **PV inputs:** the document gives functional channel count, terminal-level limits and the connector labels `VP-D4 / PV-JK00M2`. It supplies no contact numbering, polarity drawing, cable specification or definitive strings mapping.
- **AC grid:** it gives the single-phase ratings and the phrase `Plug and play`. This does not identify L/N/PE contact numbers, connector hardware, branch limits or installation configuration.
- **Monitoring/display:** WiFi, LED and application support are named. The uploaded document provides no RF layout, host UART/SPI connection, antenna dimensions, API, authentication behavior or firmware-update protocol. The supplemental module mention does not fill those gaps.
- **Internal control/debug:** MCU identity, gate-drive/sensing connections, programming pads and firmware are absent. Consequently the structured study contains empty pin maps, not guessed GPIO assignments.

These distinctions are encoded in [the source analysis](../../engineering/projects/neo-x2-wifi.analysis.json). Every supplied-document fact has a one-based page number and `source_claim` evidence status; supplemental documentary findings have separate sources.

## Candidate architecture, not a circuit

The reference UI may group the product into PV input boundaries, four MPPT functions, a candidate transformer-based conversion function, a single-phase grid output, candidate sensing/control/protection functions, WiFi/LED/application monitoring and an enclosure/thermal boundary. This is a functional study diagram. Its internal arrows are explicitly candidates. It has no physical placement, voltage-domain implementation, isolation boundary, converter-stage count or component selection.

The datasheet names reverse-polarity protection, insulation monitoring, Type III AC surge protection, AC short-circuit protection and grid monitoring. It does not disclose their circuits or measured effectiveness. A transformer label does not establish a safety isolation class, internal bus voltage or winding design. The mains/grid output places this product outside the existing regulated-5 V STM32 native-generation profile. That profile must not be used to produce unrelated native files for this source.

## Numerical screening and open requirements

All 15 nominal-current cells agree with nominal power divided by nominal voltage within 0.005 A rounding. This checks transcription and table arithmetic, not measured power factor or performance.

Conditional calculations expose questions rather than qualify a design. If 2500 W and 96.5% efficiency coincided, loss would be approximately **90.674 W**; the maximum-efficiency operating point and actual thermal derating are unknown. Four trackers simultaneously at 16 V and 18 A with that efficiency would yield about **1111.68 W**, so rated output throughout the entire MPP window cannot be assumed. At 180 V, 2500 W would require approximately **13.889 A** at unity power factor, versus the 11.36 A row. This motivates obtaining the actual current/derating envelope; it is not a finding of noncompliance. Reactive-power capability at the printed apparent-power ceiling and nighttime WiFi operating conditions also require clarification. [Input figures: PDF page 2](https://en.growatt.com/upload/file/NEO%201600~2500M-X2-WiFi%202026.5%20Update.pdf#page=2).

Before hardware development, the project needs the intended model and region, applicable hardware revision, authorized internal design inputs, connector drawings, isolation/protection requirements, component stresses, magnetics, firmware/control requirements and actual verification evidence. Integration of an existing product is a different objective from developing a new microinverter; that decision is deliberately left open.

## Repository integration and validation

[The import request](../../engineering/projects/neo-x2-wifi.import.json) creates a real, durable project with a single source document, ID `neo-x2-wifi-source`. Its text exactly equals `analysis.source.extracted_text`; changing either requires an explicit new source association. Importing it must not create native jobs, substitute an STM32 board or grant export/physical approval.

[The validation record](../../engineering/projects/neo-x2-wifi.validation.json) records the exact official-PDF match, two visually reviewed pages, 39 page-bound claims, five visually checked variant columns, 15 arithmetic checks, exact import-text binding and explicit absence of native/hardware approval. It validates the documentary study only. No native engine, schema, firmware, manufacturing adapter or historical design was changed for this analysis.
