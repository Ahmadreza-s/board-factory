# NEO X2-WiFi reproducible numerical study

Method: neo-envelope-v1.

Source PDF SHA-256: 5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb

Source text SHA-256: afed448d56a6363ec5397a8d1b0f246a2c88349ee9ce39149445db55c0560a42

Canonical analysis SHA-256: 5fd8252d5764cc9589113de5931326e8bdb2eede919c3758a45ecf86b37ac607

785 numerical rows cover all five variants. Results are conditional source-based arithmetic, not native simulation or hardware approval.

## Variant summaries

- **NEO 1600M-X2:** maximum nominal-current rounding difference 0.003478 A; conditional full-power MPP voltage 23.02821 V; at 230 V / PF 0.8, real-power boundary 1280 W and absolute reactive boundary 960 var; conditional rated loss at 96.5% efficiency 58.031088 W.
- **NEO 1800M-X2:** maximum nominal-current rounding difference 0.003913 A; conditional full-power MPP voltage 25.906736 V; at 230 V / PF 0.8, real-power boundary 1440 W and absolute reactive boundary 1080 var; conditional rated loss at 96.5% efficiency 65.284974 W.
- **NEO 2000M-X2:** maximum nominal-current rounding difference 0.004348 A; conditional full-power MPP voltage 28.785262 V; at 230 V / PF 0.8, real-power boundary 1600 W and absolute reactive boundary 1200 var; conditional rated loss at 96.5% efficiency 72.53886 W.
- **NEO 2250M-X2:** maximum nominal-current rounding difference 0.005 A; conditional full-power MPP voltage 32.38342 V; at 230 V / PF 0.8, real-power boundary 1800 W and absolute reactive boundary 1350 var; conditional rated loss at 96.5% efficiency 81.606218 W.
- **NEO 2500M-X2:** maximum nominal-current rounding difference 0.003636 A; conditional full-power MPP voltage 35.981577 V; at 230 V / PF 0.8, real-power boundary 2000 W and absolute reactive boundary 1500 var; conditional rated loss at 96.5% efficiency 90.673575 W.

## Methods and limitations

- **Nominal-current consistency:** I = P / V; absolute difference <= 0.005 A. Table arithmetic and transcription only; printed current precision does not permit extra operating current.
- **Conditional PV input/output envelope:** Pdc = 4 * Vmpp * 18; Pac_ceiling = min(Pnom, Smax, Pdc * 0.965); Irequired = Pnom / (4 * Vmpp * 0.965). All four logical trackers are assumed active at the sampled voltage/current. This is not a device efficiency curve, startup simulation, module-count assertion or validated MPPT model.
- **Conditional grid-current and P/Q/S envelope:** S_cap = min(Smax, Vgrid * Imax); P_cap = min(Pnom, S_cap * PF); |Q| = S_cap * sqrt(1 - PF^2). Assumes printed current and apparent-power limits apply simultaneously; actual country and control envelopes are unknown. Q is an absolute boundary value; leading/lagging control behavior is not verified.
- **Conditional loss and thermal-budget sensitivity:** Pout = Pnom * load; Pin = Pout / eta; Ploss = Pout * (1/eta - 1); Rtheta_required = assumed_deltaT / Ploss. 95% and 90% are analyst sensitivity cases, not vendor curves. Temperature-rise budgets are assumptions, not safe case/junction/touch limits or a verified heatsink design.
- **Unresolved efficiency-claim comparison:** Ploss_disputed = Pnom * (1/0.973 - 1); difference = Pnom * (1/0.965 - 1) - Ploss_disputed. 97.3% belongs to the generic family web page and remains unresolved for the supplied WiFi revision. Neither maximum-efficiency value is established at nameplate output.

## Assumptions

- **Unity power factor for nominal-current arithmetic:** 1 PF; analyst_reference. Source says above 0.99; this ideal arithmetic reference is not a measured power factor.
- **Printed-current transcription tolerance:** 0.005 A; source_precision_interpretation. Two-decimal table rounding only; never increases a rated current limit.
- **Four logical MPPT functions at the same sampled operating point:** 4 functional trackers; conditional_source_use. Does not resolve the literal 1/1 strings row or specify physical module, transformer, board or conductor quantities.
- **WiFi maximum-efficiency figure held constant for screening:** 0.965 fraction; conditional_source_use. The load, voltage and temperature at maximum efficiency are unknown; no device curve is inferred.
- **Sampled MPP operating voltages:** [16,20,30,40,55] V; analyst_sampling_within_source_range. 16 V arithmetic is not a startup test; the separate startup claim is 20 V.
- **Sampled printed-grid voltages:** [180,220,230,240,275] V; analyst_sampling_within_source_range. Actual country profiles and power/thermal derating remain unknown.
- **Sampled power-factor magnitudes:** [1,0.99,0.95,0.9,0.8] PF magnitude; analyst_sampling. Q is reported as an absolute boundary; no leading/lagging control law is qualified.
- **Simultaneous use of printed current and VA ceilings:** "min(Smax,Vgrid*Imax)" VA; conditional_source_use. Limits may have different test conditions. Literal current rounding is preserved; small nominal differences are not noncompliance findings.
- **Conversion-efficiency sensitivity:** [0.965,0.95,0.9] fraction; analyst_sensitivity. 95% and 90% are hypothetical sensitivity values, not manufacturer performance data. MPPT efficiency is not silently multiplied as an independent conversion loss.
- **Output-load fractions:** [0.25,0.5,1] fraction of nominal W; analyst_sampling. No part-load efficiency or control model is supplied.
- **Hypothetical temperature-rise budgets:** [20,40] K; analyst_sensitivity. These budgets are not safe temperature limits. Actual thermal resistance, component junction limits, touch limits and thermal paths remain unknown.
- **Generic-page efficiency kept as a disputed comparator:** 0.973 fraction; unresolved_external_claim. External source growatt-product differs from the exact supplied WiFi datasheet. It is never substituted into the WiFi PV envelope.

## Requirements and evidence gaps

- **REQ-SOURCE / Source and variant identity:** documented. Preserve exact PDF/text identities and all five visually reviewed model columns. Verification: Source fingerprint, exact extraction hash and model/current table assertions.
- **REQ-AC-CURRENT / Nominal-current transcription:** analytical_check. Check all 15 P/V cells using unity-PF arithmetic and printed two-decimal precision. Verification: Independently recompute P/V and absolute differences <=0.005 A.
- **REQ-PV-ENVELOPE / PV input compatibility and power envelope:** conditional_study. Compute conditional four-function voltage/current ceilings; preserve startup/range and strings ambiguities. Verification: Recompute sampled envelopes; obtain actual PV module Voc/Isc/temperature coefficients and manufacturer operating curves.
- **REQ-GRID-PQ / Grid current and reactive-power capacity:** conditional_study. Apply current and apparent-power ceilings together; PF 0.8 does not imply full nameplate W at the same VA limit. Verification: Recompute S/P/Q identities and obtain actual country-specific derating and leading/lagging capability records.
- **REQ-THERMAL / Loss and thermal evidence:** conditional_study. Quantify loss sensitivity and required thermal resistance for hypothetical rise budgets; keep all actual thermal limits unknown. Verification: Recompute Ploss and deltaT/Ploss; obtain thermal network, component ratings, airflow and measured derating evidence.
- **REQ-EFFICIENCY-SCOPE / Efficiency source conflict:** open_source_resolution. Keep 96.5% WiFi and 97.3% generic-page assertions separate and calculate their conditional loss difference. Verification: Manufacturer confirmation of exact variant/revision and efficiency conditions.
- **REQ-PROTECTION / Protection and isolation implementation:** open_design_inputs. Treat listed protections as requirements and claims until their implementation and evidence are supplied. Verification: Review authorized circuit/safety architecture and applicable type-specific test reports; no circuit is fabricated from the datasheet.
- **REQ-CONTROL / Control, sensing and firmware:** not_supplied. Candidate functional control relationships are not a supplied MCU, gate-driver or pin-level design. Verification: Obtain actual controller, sensing, algorithms, timing, firmware and debug requirements before implementation.
- **REQ-MONITORING / WiFi and host integration:** open_integration_inputs. Keep radio/module documentary clues separate from the actual host pinout and current hardware BOM. Verification: Confirm exact hardware/module revision, host interface, antenna, protocol and update/security requirements.
- **REQ-NATIVE-DESIGN / Internal CAD and manufacturing readiness:** not_supplied. External dimensions and connector labels do not establish a PCB, stackup, netlist or native manufacturing design. Verification: Obtain authorized native CAD, exact parts, fabrication constraints and measured verification; source-study archives grant none of these.

## Reproduction

Run `node scripts/lab/analyze-neo.mjs` to regenerate JSON, CSV and this report. Run `node scripts/lab/analyze-neo.mjs --check` to verify checked-in outputs. The browser uses the same pure calculator and compares the entire canonical result to its reviewed study.

No numerical result supplies an internal component quantity, pinout, circuit, operating permission or engineering/manufacturing approval.
