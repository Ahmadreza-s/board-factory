---
name: pv-tracker-analysis
description: Analyze independent tracker behavior across operating windows and compare captured energy with a known available PV envelope.
---

# PV channel and MPPT analysis

## Inputs

- Per-channel electrical envelope
- Timestamped PV-emulator curves, power and operating point

## Procedure

1. Check starting voltage, tracking window and per-channel currents independently.
2. Separate tracking loss, conversion loss and AC clipping in the accounting.
3. Compare static points and time-varying energy capture, including mismatch between channels, with a documented time window.

## Expected evidence

Per-channel operating traces and a reproducible energy balance with declared uncertainty.

## Interpretation

A catalog peak MPPT figure does not determine tracking firmware.

## Sources

- [IEC 62891 — static and dynamic MPPT efficiency](https://webstore.iec.ch/en/publication/28105)
- [Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2)
