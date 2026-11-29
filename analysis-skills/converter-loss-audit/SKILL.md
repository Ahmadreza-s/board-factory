---
name: converter-loss-audit
description: Correlate measured DC-to-AC losses and case temperatures for an independently designed converter prototype.
---

# Converter loss and thermal correlation

## Inputs

- Synchronized input/output power
- Ambient and case sensors
- Prototype revision, load and fixture

## Procedure

1. Reconcile input and output active power. Include energy storage during transients or use steady-state windows.
2. Map case-temperature bias at fixed measurement positions over loading and ambient conditions.
3. Fit correction parameters on training units. Report baseline and learned error on separately identified prototype or fabrication lots.

## Expected evidence

A loss map, thermal residuals and a validation split that excludes repeated observations of the same unit.

## Interpretation

Case-temperature correction does not establish semiconductor junction temperature or product certification.

## Sources

- [IEC 61683 — power-conditioner efficiency measurement](https://webstore.iec.ch/en/publication/5720)
- [Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2)
