# NEO prototype verification plan

Independent proposal for the supplied product family. Public test-method summaries identify evidence to obtain.

## Define each PV channel separately

P0 · Requirements

**Catalog evidence.** Four independent MPP trackers, one string per tracker, 60 V maximum DC, 20 V startup, 16–55 V tracking range, 18 A maximum operating current and 20 A short-circuit current per tracker.

**Design unknowns.** The catalog gives external limits. Semiconductor ratings, cold-start hysteresis, shared-bus interactions and sensing topology remain unknown.

**Verification.** Build a per-channel limits matrix. Record operating and absolute limits separately, along with source-page references and the selected product variant.

**Record.** A versioned input envelope and four-channel model with separate irradiance and current traces.

**Decision.** Accept the model only when each channel is bounded independently and scalar input power reconciles with the sum of the four channels.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2)

## Measure tracking performance

P1 · Behavioral model

**Catalog evidence.** The table lists 99.5% MPPT efficiency for the family.

**Design unknowns.** Tracker algorithm, perturbation rate, sampling latency and the conditions behind that single percentage are unspecified.

**Verification.** Use characterized PV-emulator profiles with a known available maximum power. Record the energy captured independently on each channel over static and dynamic profiles. Refer the applicable protocol to the responsible lab.

**Record.** Per-channel time series, source I–V curves, window definition, environment, calibration reference and uncertainty.

**Decision.** Report captured-to-available energy and static operating error for each profile. Keep this metric separate from AC conversion efficiency.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2) · [IEC 62891 — static and dynamic MPPT efficiency](https://webstore.iec.ch/en/publication/28105)

## Close the power and loss budget

P1 · Architecture

**Catalog evidence.** AC nominal power ranges from 1,600 W to 2,500 W across five models. The maximum listed conversion efficiency is 96.5%.

**Design unknowns.** The load, temperature and voltage at peak efficiency are not stated. A full DC-link schematic, transformer details, magnetics and device models are missing.

**Verification.** Compare predicted and metered DC input power with true AC active power at identical timestamps. Use P_loss = Σ(Vpv × Ipv) − P_ac only at steady state or account for stored-energy changes.

**Record.** Efficiency map indexed by variant, loading, input voltage and ambient condition. Retain both raw meter traces and uncertainty.

**Decision.** Reconcile losses within the measurement uncertainty. A 2,500 W example would dissipate about 90.7 W only if the device reached 96.5% at that operating point.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2) · [IEC 61683 — power-conditioner efficiency measurement](https://webstore.iec.ch/en/publication/5720)

## Establish thermal headroom

P2 · Instrumented prototype

**Catalog evidence.** Natural convection and an operating ambient range of −40 °C to +65 °C are listed.

**Design unknowns.** Heat-spreader construction, material conductivity, interface resistance, component junction limits, derating and mounting conditions are unknown.

**Verification.** Compare case measurements at repeatable sensor positions with a revision-specific loss map and ambient reference. Preserve orientation, airflow, test duration and equilibrium criterion.

**Record.** Thermocouple location map, calibrated temperatures, power loss and revision. Train a case-temperature residual model only on comparable setups.

**Decision.** A passing ambient or case measurement alone cannot establish junction margins. Review component-level limits and thermal resistance with the hardware design.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2) · [IEC 61683 — power-conditioner efficiency measurement](https://webstore.iec.ch/en/publication/5720)

## Verify AC operation and protection

P2 · Qualified grid lab

**Catalog evidence.** The catalog lists single-phase 220/230/240 V nominal AC, >0.99 power factor, THDi <3% and grid monitoring. Country settings can change voltage and frequency limits.

**Design unknowns.** Control-loop gains, sensing latency, relay behavior, fault protection implementation and country-specific trip settings are unavailable.

**Verification.** Define the supported grid profile with the responsible qualification lab. Evaluate active/reactive power, true power factor, harmonics, state transitions and reconnect behavior using the approved controlled setup.

**Record.** Electrical safety review, selected country profile, calibrated power-quality report, firmware hash and test conditions.

**Decision.** A PWM waveform into a resistor demonstrates the proposed switching model. A model-specific qualification report is needed to support grid performance claims.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2) · [IEC 63409-3 — grid-connected basic operations](https://webstore.iec.ch/en/publication/75094)

## Obtain an anti-islanding result

P3 · Independent qualification

**Catalog evidence.** The catalog claims grid monitoring and lists IEC 62116 among its standards references.

**Design unknowns.** Detection method, certification scope, protective interface and tested firmware revision are not disclosed.

**Verification.** Commission qualified evaluation against an applicable anti-islanding test plan. Track the complete configuration and independent test outcomes before enabling interconnection.

**Record.** Independent report with unit serial, firmware version, test setup, outcome, timing and uncertainty.

**Decision.** Retain an open qualification item until an authorized review connects the actual prototype configuration to the report. A simulated event cannot close this item.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2) · [IEC 62116 — anti-islanding test method](https://webstore.iec.ch/en/publication/6479)

## Fit and seal the as-built enclosure

P2 · Mechanical first article

**Catalog evidence.** The listed external size is 396 × 270 × 45 mm, weight 5.1 kg, with IP67 protection.

**Design unknowns.** Internal board coordinates, gasket compression, wall thickness, cable glands and fastening specifications are unavailable.

**Verification.** Use dimensional coupons and a first article to inspect fit, connector clearance and mechanical tolerance. Evaluate ingress protection on the assembled enclosure under the applicable protocol.

**Record.** Measured dimensions, fit evidence, revision-matched enclosure and independent ingress report.

**Decision.** Release the fit prototype separately from sealing qualification and tooling approval. The product’s catalog rating belongs to the manufacturer assembly.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2) · [IEC 60529 — enclosure IP classification](https://webstore.iec.ch/en/publication/2452)

## Trace firmware and telemetry to hardware

P2 · Controlled board bring-up

**Catalog evidence.** The catalog identifies Wi-Fi monitoring and an LED/app display.

**Design unknowns.** The product’s MCU, connector pinout, original firmware, communication payloads and fault logic are unknown.

**Verification.** For the independently designed acquisition board, compare calibrated conditioned inputs with logged channel readings. Record reset behavior, sample timing, packet loss and build identification.

**Record.** Board netlist revision, firmware digest, programmer log, calibrated input/output samples and reproduced fault logs.

**Decision.** Keep first-article acquisition results attached to that board. Re-test when pin mapping, firmware or analog conditioning changes.

[Supplied Growatt catalog, page 2](https://ahmadreza-s.github.io/board-factory/assets/neo-catalog.pdf#page=2)
