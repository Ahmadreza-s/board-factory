# NEO microinverter

Source: Growatt NEO 1600–2500M-X2 (WiFi)
Variant: NEO 2500M-X2

## Requirements
- Nominal active / apparent power — 2500 W / 2500 VA (catalog p. 2)
- Recommended module STC power — 500–700+ W (catalog p. 2)
- Maximum DC voltage — 60 V (catalog p. 2)
- Start / MPP operating window — 20 V / 16–55 V (catalog p. 2)
- Independent trackers / strings per tracker — 4 / 1 (catalog p. 2)
- Input / short-circuit current per tracker — 18 A / 20 A (catalog p. 2)
- Nominal single-phase AC voltage — 220 / 230 / 240 V (catalog p. 2)
- Nominal AC current at 230 V — 10.87 A (catalog p. 2)
- Grid frequency — 50 / 60 Hz (catalog p. 2)
- Maximum efficiency / MPPT efficiency — 96.5% / 99.5% (catalog p. 2)
- Enclosure dimensions (W × H × D) — 396 × 270 × 45 mm (catalog p. 2)
- Mass / published ingress protection — 5.1 kg / IP67 (catalog p. 2)
- Operating temperature — −40 to +65 °C (catalog p. 2)
- Topology / cooling — Transformer / natural convection (catalog p. 2)
- Monitoring / display — Wi-Fi / LED + app (catalog p. 2)

## Functional design
- Photovoltaic inputs — Four independent solar strings deliver DC power to the inverter. Separate inputs let each panel operate under its own light conditions. [Catalog · p. 2]
- Maximum power tracking — Each tracker finds a useful operating point for one solar panel. A shaded panel can change its own output while the other three channels continue delivering power. [Catalog · pp. 1–2]
- Magnetic conversion — The catalog identifies a transformer topology. The transformer changes the voltage level through magnetic coupling between windings. [Catalog · p. 2 / proposed geometry]
- AC output stage — The product delivers single-phase AC. Its final switching circuit, grid synchronization and protection controls require a product-specific electrical design. [Catalog · p. 2]
- Measurement and control — Board Factory’s independent ACQ4 board measures four conditioned analog voltages with an on-board ATtiny1614. It provides a concrete subsystem for prototyping and review. [Board Factory design · ACQ4 Rev A]
- Wireless telemetry — Wi-Fi provides a link between the inverter and its monitoring app. The catalog names the interface and leaves the radio module and protocol unspecified. [Catalog · pp. 1–2]

## Open engineering items
- Power schematic, switch ratings and magnetics
- Isolation, surge protection and power sensing
- Grid synchronization, anti-islanding and control firmware
- Thermal, EMC, sealing and first-article qualification

## Design basis
Independent reference design.

## Review notes
No review notes recorded.
