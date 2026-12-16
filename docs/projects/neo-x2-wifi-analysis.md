# Growatt NEO X2-WiFi source study

Recorded 2026-12-16. Project source ID: `neo-x2-wifi-source`.

## Product and present engineering state

The supplied two-page document describes the **Growatt NEO 1600-2500M-X2 (WiFi) single-phase, grid-connected solar microinverter family**. It is a finished power-conversion product with a WiFi monitoring interface. It is not a standalone RF module, a generic STM32 controller board, a battery inverter or a source CAD design. The manufacturer identifies the family as a 1600-2500 W, four-in-one microinverter. [Growatt product page](https://en.growatt.com/products/neo-1600-2500m-x2).

This project is a document/reference study. Its outputs include page-cited specifications, variant comparisons, interface boundaries, a candidate function map, a requirements and evidence-gap register, and an executable five-variant numerical study. It has **no verified internal BOM, schematic, PCB, pinout, firmware, native simulation, manufacturing package or physical qualification**. A four-tracker function count must not become four PCB assemblies, four transformers or invented BOM quantities.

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

## Executable numerical study

Method `neo-envelope-v1` produces **785 numerical rows across all five variants**. It contains five operations: 15 nominal-current rows, 80 PV-envelope rows, 500 AC-envelope rows, 180 loss/thermal-sensitivity rows and 10 efficiency-discrepancy rows. Each result records its model, equation/tool, explicit inputs, units, source page, status and limitation. The arithmetic evaluates conditional terminal-level bounds; it does not execute SPICE, a converter/control model, thermal CAD or physical hardware.

The complete reviewed data is available as [JSON](../../engineering/projects/neo-x2-wifi.study.json), [CSV](../../engineering/projects/neo-x2-wifi.study.csv) and a [generated method report](../../engineering/projects/neo-x2-wifi.study.md). These files are produced by the same browser-safe calculator used for interactive reruns. The source claims and the analytical assumptions remain separate. [Source input figures: PDF page 2](https://en.growatt.com/upload/file/NEO%201600~2500M-X2-WiFi%202026.5%20Update.pdf#page=2).

### Nominal-current consistency

For each model at 220, 230 and 240 V, the calculation compares the printed current with `I = Pnom / V`, using unity power factor as an arithmetic reference. All **15 cells agree within 0.005 A**, the half-unit corresponding to the printed two-decimal current precision. This tolerance checks transcription; it never increases an allowable operating current. The 2250 W / 240 V cell has the largest rounding difference, exactly 0.005 A. The source's power-factor claim above 0.99 is not replaced with a measured unity value.

### Conditional PV input/output envelope

Samples use MPP voltages of 16, 20, 30, 40 and 55 V, four logical tracker functions, 18 A per function, and the WiFi document's maximum conversion-efficiency figure, 0.965:

```text
Pdc = 4 × Vmpp × 18 A
Pac_ceiling = min(Pnom, Smax, Pdc × 0.965)
Irequired_per_tracker = Pnom / (4 × Vmpp × 0.965)
Vmpp_min_for_nameplate = Pnom / (4 × 18 A × 0.965)
```

All four functions are assumed active at the same sampled operating point. The constant peak-efficiency figure supplies a screening scenario, not an efficiency map. It does not resolve the `1/1` strings row, select PV modules, establish physical channel construction or prove simultaneous operation.

The conditional minimum per-function MPP voltages for nameplate output are **23.028 V at 1600 W, 25.907 V at 1800 W, 28.785 V at 2000 W, 32.383 V at 2250 W and 35.982 V at 2500 W**. At the 16 V sample, the common assumed DC total is 1152 W and the AC arithmetic ceiling is **1111.68 W**. At 20 V, that ceiling is **1389.60 W**. These examples show why the MPP voltage window cannot be interpreted as a promise of full nameplate power at every point.

The separately printed 20 V startup claim and 16 V minimum MPP claim refer to different conditions. A 16 V steady-state arithmetic sample is not a startup test and does not by itself establish a contradiction. Actual startup behavior, temperature-dependent module open-circuit voltage, short-circuit current, string arrangement and manufacturer operating/derating curves remain required inputs. The module-STC labels ending in `W+` are preserved as labels; they are not hard upper limits for a fabricated array-sizing calculation.

### Conditional grid-current and reactive-power envelope

The study samples 180, 220, 230, 240 and 275 V and power-factor magnitudes of 1, 0.99, 0.95, 0.9 and 0.8. It uses the literal printed maximum current, with no rounding allowance added:

```text
S_cap = min(Smax, Vgrid × Imax)
P_cap = min(Pnom, S_cap × |PF|)
|Q| = S_cap × sqrt(1 − |PF|²)
Irequired_for_nameplate = Pnom / (Vgrid × |PF|)
```

These are current-and-VA-constrained boundary calculations, conditional on the printed limits applying together. Country settings, protection behavior and simultaneous leading/lagging capability are not supplied. `|Q|` is an absolute boundary; no control law or sign convention for a measured device is inferred. Small nominal-voltage differences arising from the rounded current values are kept visible rather than corrected into extra authorized current.

At 230 V and PF 0.8, the conditional `(real W, absolute reactive var)` boundaries are **(1280, 960), (1440, 1080), (1600, 1200), (1800, 1350) and (2000, 1500)** for the 1600, 1800, 2000, 2250 and 2500 variants respectively. A 2500 VA ceiling therefore does not imply simultaneous 2500 W output at PF 0.8. At 180 V and unity PF, 2500 W would require **13.889 A**, while the printed current limit is 11.36 A. Applying that printed current yields a conditional real-power ceiling of **2044.8 W**. This identifies a needed manufacturer derating/capability curve; it is not a finding of noncompliance.

### Loss and thermal-budget sensitivity

The study evaluates output fractions of 0.25, 0.5 and 1 at efficiencies of 0.965, 0.95 and 0.90. Only 0.965 is the supplied WiFi maximum-efficiency assertion. The other efficiencies are explicitly hypothetical sensitivity cases. MPPT efficiency is not silently multiplied into conversion efficiency as an additional independent loss.

```text
Pout = Pnom × output_fraction
Pin = Pout / eta
Ploss = Pout × (1 / eta − 1)
Rtheta_required = assumed_temperature_rise / Ploss
```

If nameplate output and 96.5% efficiency coincided, losses would be **58.031, 65.285, 72.539, 81.606 and 90.674 W** across the five variants in increasing power order. Neither the maximum-efficiency operating point nor a part-load efficiency curve is supplied. For the 2500 W variant, the hypothetical 90% case instead gives **277.778 W** of loss; that is a sensitivity result, not a measured product loss.

Temperature-rise budgets of 20 and 40 K are analytical assumptions. At the 2500 W / 96.5% case, they imply required _lumped_ thermal resistances of approximately **0.220571 and 0.441143 K/W**. They do not establish actual thermal resistance, semiconductor junction temperature, case/touch limits, heatsink geometry or safe operation at the printed maximum ambient temperature. The document supplies none of those thermal paths or limits, so the study does not invent them.

### Efficiency-source discrepancy

The 97.3% generic-page assertion is calculated only in a separately labeled comparison; it is never substituted into the WiFi PV envelope. At an assumed 2500 W operating point, 97.3% would imply **69.373 W** of loss instead of **90.674 W** at 96.5%, a **21.301 W** difference. Both are conditional uses of peak claims at a load where those efficiencies have not been demonstrated. This quantifies the practical effect of the unresolved source discrepancy without asserting a thermal improvement or identifying the hardware variant to which 97.3% belongs. [Conflicting generic family page](https://en.growatt.com/products/neo-1600-2500m-x2).

## Requirements, part information and next decisions

The structured study contains **10 requirements**, each with a decision, source-fact links, status, verification method, evidence output and related gaps. `REQ-SOURCE` and `REQ-AC-CURRENT` cover the completed source and transcription checks. `REQ-PV-ENVELOPE`, `REQ-GRID-PQ` and `REQ-THERMAL` have completed conditional studies and open operating/physical evidence. `REQ-EFFICIENCY-SCOPE` requires manufacturer resolution of the revision discrepancy. `REQ-PROTECTION`, `REQ-CONTROL`, `REQ-MONITORING` and `REQ-NATIVE-DESIGN` remain open because their actual implementation inputs are not supplied. The full matrix is retained in the JSON and generated report, so each status has a reproducible reason.

The **eight part/integration information groups** identify what must be obtained without pretending to be a BOM:

- **PV integration:** exact module MPNs, Voc/Isc and temperature coefficients; definitive string/parallel arrangement and connector drawings.
- **Conversion components:** authorized topology, device stresses/transients, exact semiconductor/passive parts, magnetics and stage/component quantities.
- **Grid interface:** country settings and derating envelope, AC connector contacts, protective/disconnection architecture and exact components.
- **Auxiliary power and isolation:** rails, insulation class, transformer construction and applicable electrical clearances, tied to environment/altitude.
- **Control and firmware:** controller, driver and sensor identities; pinouts, algorithms, timing, firmware and debug/programming interfaces.
- **WiFi integration:** relationship of the supplemental module clue to the current hardware; host voltage/pinout/protocol, antenna and update/security requirements.
- **Mechanical and thermal construction:** PCB outline/count/stackup, mounts/material/seals, mating parts, thermal paths and actual component/case/junction limits.
- **Verification evidence:** exact hardware revision, test conditions, operating/thermal/protection/grid/EMC records and applicable type-specific conformity evidence.

Every group retains `quantity: null` and `selected_mpn: null`. The register is suitable for requirements and procurement discussions; it cannot be used as a purchasing list or board assembly BOM.

The concrete next decision is whether the objective is to **integrate an existing microinverter** or **develop a new product**. Integration needs the exact model, region, mating interfaces, approved installation information and operating-envelope confirmation. New development additionally needs an authorized native electrical design, full component/insulation/thermal requirements, control/magnetics models and a corresponding verification program. A commercial datasheet alone does not determine that design. The requirements, hardware and verification roles in the study record their completed document/numerical work and the separate missing inputs that prevent physical-design qualification.

## Reproduction, identity and verification

Run these commands from the repository root:

```sh
node scripts/lab/analyze-neo.mjs
node scripts/lab/analyze-neo.mjs --check
npx tsx --test tests/lab-neo-study.test.ts
```

The first command regenerates the reviewed JSON/CSV/method report from the full source analysis; the second checks those files without rewriting them. The browser uses the same pure calculator. Each run snapshots its input, validates the reviewed source identity and critical source/model cells, recomputes all rows, and hashes the complete canonical analysis and exact extracted text. Canonical JSON recursively sorts object keys while preserving array order. Results contain no timestamp or raw source-text copy, so the same inputs produce the same study.

For this reviewed version:

- Source text SHA-256: `afed448d56a6363ec5397a8d1b0f246a2c88349ee9ce39149445db55c0560a42`.
- Canonical analysis SHA-256: `5fd8252d5764cc9589113de5931326e8bdb2eede919c3758a45ecf86b37ac607`.
- Canonical study SHA-256: `2387fc1c56364dce1deb09a86278fce82a3bb25e533c66e6ef87d5b7b7e78a44`.

**Eleven focused tests passed**, covering all current cells, PV/current/VA limits, reactive power, losses/thermal budgets, the separate efficiency comparator, source/import binding, unknown quantities, canonical hashing, finite scenario validation, source tampering, input snapshots and export content. A separate acceptance implementation independently recalculated **830 numeric comparisons across all 785 rows** without importing the study calculator and obtained the same canonical study hash. This establishes reproducible arithmetic and source binding; it supplies no physical-performance approval.

## Repository integration and validation

[The import request](../../engineering/projects/neo-x2-wifi.import.json) creates a real, durable project with a single source document, ID `neo-x2-wifi-source`. Its text exactly equals `analysis.source.extracted_text`; changing either requires an explicit new source association. Importing it must not create native jobs, substitute an STM32 board or grant export/physical approval.

[The validation record](../../engineering/projects/neo-x2-wifi.validation.json) records the exact official-PDF match, two visually reviewed pages, 39 page-bound claims, five visually checked variant columns, 15 current-table checks, 785 conditional numerical rows, exact import-text binding and the study/analysis hashes. It preserves the absence of native/hardware approval. The import body and original extracted source text remain unchanged as the numerical study is added. No native engine, schema, firmware, manufacturing adapter or historical design was changed for this analysis.

The deliverable distinction is explicit: source study, requirements, candidate functional architecture, numerical results and evidence gaps are available; internal native circuit/PCB/mechanical models, firmware, verified internal BOM and manufacturing files are not supplied by this PDF. A study archive or a passed arithmetic check does not change that availability.
