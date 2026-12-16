# Independent four-MPPT microinverter reference architecture

Design family: `neo-independent-2500`. Revision: `neo-independent-v1`.

This is an independently authored engineering candidate based on the supplied Growatt terminal-level requirements. It has its own circuit partitioning, selected candidate devices, controller interfaces and models. It does not reproduce the commercial product's undisclosed internal design. No TI reference CAD has been copied into this design.

The machine-readable authority is [specification.json](specification.json). [component-evidence.json](component-evidence.json) records the primary datasheets and explicit pin representations. [requirements.json](requirements.json) distinguishes analytical design targets, native artifacts and unfinished physical engineering.

## Topology and domain boundaries

```mermaid
flowchart LR
  PV[Four PV inputs<br/>16–55 V, 18 A each] --> B[Four synchronous boosts<br/>250 kHz, 47 µH each]
  B --> LV[80 V common primary bus]
  LV --> P[One phase-shifted full bridge<br/>100 kHz, primary 4 turns]
  P --> T[Custom isolation transformer<br/>secondary 40 turns]
  T --> R[Four-diode rectifier<br/>1 mH output filter]
  R --> HV[420 V secondary DC link<br/>940 µF]
  HV --> H[Full H-bridge<br/>40 kHz unipolar model]
  H --> F[LCL filter and damping]
  F --> G[Grid interface candidate<br/>230 VAC, 50/60 Hz]
  CL[LV STM32G474] -. PWM / sensing .-> B
  CL -. PWM / sensing .-> P
  CH[HV STM32G474] -. PWM / sensing .-> H
  CL <-. Isolated UART / permits .-> CH
```

`LV_GND` is the common primary-side return. `HV_DC_N` is the isolated secondary DC-link return. `PE` is a separate protective-earth/chassis boundary. None of these names silently establishes a neutral/earth bond. The H-bridge output nodes are `H_A` and `H_B`; the draft differential LCL path sits between those switching nodes and the named output interfaces. `GRID_N` is not `HV_DC_N`.

There are five native board candidates: `lv-control`, `hv-control`, `mppt-boost`, `isolated-psfb` and `grid-inverter`. The two controller boards use actual new STM32G474VET6 devices, each on a proposed 120 × 85 × 1.6 mm, four-layer board. Their auxiliary and sensor connectors carry domain-referenced low-level signals. They do not carry raw PV, 80 V, 420 V or mains into MCU pins. The boost power-card design is instantiated four times; the PSFB and grid boards are single assemblies. These three power-module designs contain actual independent circuit connections and placement/routing attempts; their high-current, magnetic, transient and protection engineering must be assessed separately from controller connectivity.

## Input, startup and power contract

Each of the four PV inputs has a design operating range of 16–55 V, a 60 V maximum-input requirement and an 18 A operating-current ceiling. The source's 20 V startup figure is preserved: a 16 V operating sample does not assert a 16 V cold start. The source's 20 A short-circuit-current figure is not substituted for the normal current limit or a designed hardware trip threshold.

The maximum output target is 2500 W / 2500 VA. The stated analytical power budget uses boost, isolated-converter and inverter efficiency assumptions of 0.98, 0.94 and 0.98, respectively. Their product is **0.902776**. These are design budgets requiring verification, not measured efficiencies or a use of the Growatt peak claim. The supervisory firmware uses a slightly lower **0.900** upper request-permission factor. This is a voltage-times-current-cap envelope, not a measurement of physically available PV power.

```text
Ppv_available = sum(Vpv_i × min(Iavailable_i, 18 A))
Pout_budget = min(2500 W, Ppv_available × eta_budget,
                  min(2500 VA, Vgrid × 11.36 A) × |PF|)
```

At equal PV voltages and the 18 A ceiling, the cascade-budget output ceilings are approximately **1040.00 W at 16 V, 1300.00 W at 20 V, 1950.00 W at 30 V and 2500 W at 40/55 V**. The analytical full-power threshold is about 38.462 V per input when all four supply 18 A. Actual switching-model efficiencies must be reported separately and may lower those ceilings. A model transferring power successfully does not prove the efficiency budget.

The AC continuous-current design ceiling is 11.36 Arms. At 180 Vrms this permits at most 2044.8 W at unity PF before PV limits. At PF 0.8, a 2500 VA ceiling permits at most 2000 W; full nameplate W and the maximum reactive boundary are not simultaneously promised.

## Boost stage

Each channel connects its 47 µH inductor from `PV_P` to the switch node. The upper MOSFET connects drain to `LV80_P` and source to the switch node. The lower MOSFET connects drain to the switch node and source to `LV_GND`. Each selected MOSFET is an **IPT034N15NM6**, with its 150 V drain rating retained as a component limit. The driver candidate is **UCC27211ADRMR**, supplied from a separate 12 V bias rail. Its independent HI/LI inputs require actual external permit gating and deadtime; they have no separate disable input.

```text
Dboost = 1 − Vpv / Vlv
DeltaIpp = Vpv × (1 − Vpv / Vlv) / (Lboost × fs)
```

At the 80 V nominal bus, the maximum ideal ripple over the operating window occurs at 40 V and is approximately **1.702 A peak-to-peak**. The inductor design targets are 20 Arms, at least 25 A saturation capability and at most 8 mΩ DCR, with the applicable hot-current conditions still to be established. No finished inductor MPN is selected by this arithmetic.

The UCC27211 120 V HB limit must include the switch-node excursion plus bootstrap bias. A 105 V switch-node target plus a 12 V bootstrap rail reaches 117 V, leaving only 3 V to that component limit. This is a strict ringing/clamp and measurement gate, not generous transient margin. The LV MOSFET's 150 V rating does not remove the driver's lower limit.

The MOSFET datasheet distinguishes **Qg = 69 nC typical / 86 nC maximum at the stated 10 V test** from **Qoss = 205 nC**. The bootstrap calculation uses an explicitly assumed 100 nC charge budget at the proposed 12 V bias. A 1 µF nominal bootstrap capacitor with at least 0.7 µF effective capacitance gives about 0.143 V charge droop before leakage/driver-current effects. Gate-charge variation and bias current still require verification.

## Isolated converter and custom magnetics

The single PSFB uses four primary MOSFETs and two UCC27211 half-bridge drivers. The primary is connected between the bridge leg nodes through a proposed 100 µF, 160 V DC-blocking bank. Its 60 Arms target is an unselected bank requirement; a capacitance value alone does not establish an adequate component. The secondary uses four **C6D10170H** diodes in a full-wave bridge and a 1 mH series output inductor.

The final candidate turns ratio is **40/4 = 10**. It includes normal DC-link ripple/regulation and hot rectifier drops in the duty calculation. The 80 V bus has a declared ±1.6 V regulation budget and ±1 V ripple budget, producing a 77.4–82.6 V analytical range. The primary bridge/copper allowance is 1.5 V, the output-filter allowance 2 V, and the hot rectifier allowance is 2 × 2.8 V. Maximum command duty is 0.94 after the declared 0.04 deadtime and 0.02 other reserves. A 0.32 commutation-duty budget leaves a 0.62 usable secondary effective-duty ceiling. Command duty and effective duty are separate quantities.

```text
Deffective_required = (Vhv + 2 × Vf + Vfilter_drop)
                      / ((Vlv − Vprimary_drop) × 10)
```

At the conservative normal-HV peak of 435.284 V and minimum LV input, the required effective duty is approximately **0.58351**, leaving about **0.03649** to the declared 0.62 effective-duty limit. The 1.45 V diode value used in an ideal switching scenario is not the hot worst-case value.

The candidate core is **TDK B66387G0000X187, E65/32/27 N87**, with source effective/minimum areas of 535/529 mm² and nominal AL of 7900 nH. Four primary turns imply a nominal magnetizing inductance of 126.4 µH before construction/tolerance effects. A conservative full square-wave 88 V screen gives:

```text
Bpk = Vprimary / (4 × fs × Nprimary × Amin) ≈ 0.10397 T
```

That calculation uses actual primary applied voltage and time rather than the secondary effective duty. It does not select a bobbin, wire/foil/litz geometry, creepage system or finished transformer. Winding fill, skin/proximity loss, interwinding capacitance, DC flux balance, leakage, saturation and thermal performance remain unfinished.

Leakage is evaluated at an explicit **0.8 µH primary-referred model corner**. The first-order current-reversal screen is:

```text
Isecondary_budget = 2500 W / (0.98 × Vhv_min)
Iprimary_peak_budget = 10 × (Isecondary_budget + 1.2 A / 2) + Imag_peak
DeltaD_leakage = 4 × fs × Lleak × Iprimary_peak_budget / (77.4 V − 1.5 V)
Dcommand_required = Deffective_required + DeltaD_leakage
Total_period_utilization = Dcommand_required + 0.04 + 0.02
```

Using minimum magnetizing inductance from the core AL tolerance gives approximately **71.228 A** primary peak and **0.30030** commutation-duty loss. The required phase command is approximately **0.88381**, below its **0.94** ceiling. Adding timing reserves gives total period utilization of approximately **0.94381**, below unity. Both forms leave about **0.05619** margin; timing is not deducted twice. This replaces an unrealistic assumption that a 2% commutation allowance had already been achieved. The real switched model must evaluate the declared leakage corner; the calculation does not prove a manufactured transformer or a ZVS region. [TI's PSFB discussion](https://www.ti.com/document-viewer/lit/html/SLUP414) explains the leakage/duty/ZVS tradeoff.

The sourced **B66388B1000T001** coil-former candidate has a 426 mm² winding window and uses one core set. Independent copper-area planning targets of 12 mm² primary and 2 mm² secondary give a bare-copper window fraction of approximately **0.30047** for four and forty turns. The 60/10 Arms winding targets and these copper areas are planning assumptions. Litz packing, insulation, creepage margins, interleaving, terminals, skin/proximity loss and temperature rise reduce the usable space; no finished winding is qualified by that fraction.

At the normal LV maximum the ideal secondary pulse magnitude is approximately **826 V**, before leakage ringing. At the 88 V trip boundary it reaches **880 V**. The revised rectifier is a sourced **1700 V** device with a **1400 V** model reverse-transient target. Actual 1200 V candidate overstress triggered this component change; it is not a relabeling of the old trace as a pass. A fresh all-corner leakage/snubber model and physical validation are required. The primary MOSFET and driver ratings are unchanged. Nominal/hot linear MOSFET model resistances of 3.4/7 mΩ are explicit model cases; 7 mΩ is an analyst stress assumption rather than a guaranteed hot specification. Full primary RMS current, switch/copper loss, current-loop layout, magnetic construction and heatsinking remain physical engineering gates.

## DC link, inverter and LCL

The HV link uses 420 V nominal and a 940 µF, at least 500 V capacitor-bank target. Its nominal stored energy is **82.908 J**. Single-phase ripple calculations use a deliberately explicit `2500 / 0.98 = 2551.02 W` power-ripple budget and a ±5 V regulation allowance. This is a conservative analytical scenario using the inverter efficiency budget, not a measured waveform.

```text
DeltaVpeak_small = Pripple / (4 × pi × fgrid × C × Vdc)
Vmin_exact = sqrt(Vdc² − Pripple / (2 × pi × fgrid × C)) − 5 V
Vmax_exact = sqrt(Vdc² + Pripple / (2 × pi × fgrid × C)) + 5 V
```

At 50 Hz, the small-ripple estimate is about 10.284 V peak. The exact-energy lower corner is about **404.587 V**; the larger linear upper estimate is retained conservatively, giving **435.284 V**. Actual capacitor ESR, ripple-current rating, life, precharge/discharge and control behavior are pending.

The four inverter switches are **SCT040H65G3-7**, controlled by two **UCC21520DWR** drivers. Linear switching models use the 63 mΩ cold maximum and a separate 100 mΩ analyst stress case; the latter is not a guaranteed hot specification. The SiC gate-bias target is 18 V. Every high-side output supply is referenced to that MOSFET's Kelvin source, using a separate floating bias supply. The high-side supply must not be tied to `HV_DC_N`. Driver DISABLE is pulled high by default; valid local hardware permits are required to enable it. The 20 kΩ DT resistor gives a nominal 200 ns using the datasheet equation, with actual tolerance/timing still to be verified.

The differential LCL model uses 1 mH, 2.2 µF and 0.47 mH, with 4.7 Ω in series with the shunt capacitor. The ideal resonance is about **6000.93 Hz**. Its 40 kHz switching frequency and candidate 25 A saturation target are explicit, while the actual magnetic parts, damping dissipation and closed-loop/grid-impedance stability remain open.

The independent candidate operating grid window is **180–260 Vrms**, with 220/230/240 V stage scenarios and configurable nominal 50/60 Hz. A 15 V peak filter/control reserve is included in the modulation screen:

```text
mrequired = (sqrt(2) × Vgrid + 15 V) / Vdc_min
```

At 260 V this gives approximately **0.94589**, below the 0.95 limit. The source's 275 V endpoint would need about 0.998 with that reserve and is **unsupported by this candidate**. It requires a coordinated bus/stage redesign and fresh verification. The source range remains in the source study; it is not silently claimed as achieved.

## Controllers and actual interface contract

The LV MCU reserves twelve HRTIM outputs for four boost pairs and the two PSFB legs. The HV MCU uses four outputs for the grid bridge. The authoritative physical/alternate-function map is [cad/mcu-pin-map.json](cad/mcu-pin-map.json), independently cross-checked by the CAD owner against the ST datasheet and native KiCad symbol. In particular, PC8/PC9 HRTIM E outputs use AF3, whereas the other selected HRTIM pairs use AF13. The chosen MCU has no VCAP pins.

Each control board accepts an external regulated 5 V supply and uses **TLV75533PDBVR** for 3.3 V. Every MCU supply pair has local decoupling; analog supply/reference filters are separately routed. An **ISO7742FDWR** transfers two UART directions and two active-high permits between the domains. Its F suffix defaults outputs low. Ground planes, supply rails and connector returns remain separated across the proposed isolation strip; this geometric choice still needs system insulation review.

Candidate supervisory limits include LV enable at 77–83 V and trip below 74 V or above 88 V; HV run trip below 380 V or above 450 V; control-temperature trip at 80°C with rearm below 70°C; heartbeat/peer-permit and hardware-trip supervision; and explicitly analytical frequency windows around the selected 50/60 Hz mode. These are new design choices requiring verification, not certified country grid codes.

The firmware contains portable supervisory/closed-loop candidates and actual ARM peripheral-source implementation. Physical arming remains factory-disabled, so default gate and relay outputs stay off. ADC calibration, synchronized HRTIM/ADC operation, PLL/current-loop stability and independent trip timing require commissioning and hardware evidence. A compiler-produced ELF or a host/SIL test does not establish an operational grid controller.

## Rectifier iteration, loss budget and measured-power input

The previous ratio-10 switching model actually exceeded the 1200 V diode rating: the 100 ms, 77.4 V, 0.8 µH, 150 Ω / 220 pF case reached approximately 1248.25 V across an individual diode. A shorter load-step case reached approximately 1317.8 V and had not settled. Increasing the RC capacitance reduced ringing but increased modeled resistor loss substantially: the 330 Ω / 1 nF alternative dissipated about 97.9 W, while 220 Ω / 2.2 nF dissipated about 216.4 W. These are retained characterization failures/alternatives, not qualification of the replacement.

The selected new candidate is [Wolfspeed C6D10170H](https://assets.wolfspeed.com/uploads/2024/02/Wolfspeed_C6D10170H_data_sheet.pdf), Rev 1 August 2024. The primary PDF was downloaded, hashed and its package drawing visually inspected. Pages 1–2 specify 1700 V and 10 A at a 160°C case; forward drop at 10 A is 1.45 V typical / 1.7 V maximum at 25°C and 2.0 V typical / 2.8 V maximum at 175°C. Page 5 defines lead 1 as cathode, lead 2 as anode and metal case 3 as cathode, with 10.88 mm lead pitch. The actual native package must change to TO-247-2; case/heatsink insulation remains an assembly requirement.

The first 1700 V model with 150 Ω / 220 pF still failed the unchanged 1400 V target at high-LV/tolerance corners (up to approximately 1448.9 V). A bounded measured comparison selected **330 Ω / 330 pF**. The alternative 220 Ω / 330 pF left only 2 V steady target margin and was rejected; 220 Ω / 470 pF passed but dissipated about 10 W more in the comparable worst-load-step scenario. A constant 53 pF per-diode high-bias capacitance uses the datasheet's 800 V typical point; it does not reproduce the 1227 pF zero-bias capacitance, nonlinear stored charge or package parasitics. Forward-drop point fitting is a quasistatic approximation, not a vendor switching/temperature model. Fresh low/high-LV, hot-resistance, load-step, RC-tolerance and capacitance-sensitivity runs must keep every diode's K−A peak below 1400 V. Average/peak resistor power and pulse energy determine the actual snubber assembly; no resistor or pulse capacitor MPN has been guessed.

The isolated-stage efficiency assumption is reduced to 0.94. At a 2500 W AC target, its modeled output budget is 2500/0.98 ≈2551 W and its total loss allowance is about 162.8 W. A simple 60 Arms / 7 mΩ two-switch conduction screen alone gives 50.4 W, and the hot rectifier drop screen gives about 35.3 W, before snubber, switching, transformer, winding and auxiliary loss. The source product's 96.5% peak efficiency is not achieved or inherited. The inverter's separate 0.98 assumption allows approximately 51 W loss at 2500 W output; even a favorable idealized cold/hot waveform cannot prove omitted device/core losses fit that allowance.

The supervisory PV request-permission factor is 0.900, giving a 1036.8 W cap for four 16 V / 18 A inputs. This ceiling is distinct from measured available PV power and actual delivered input power. The HV controller receives an additional conditioned bipolar `DC_I_SENSE` input on PC1 / ADC1_IN7 / physical pin 16. Its declared scenario is 0–3.3 V, 1.65 V zero, ±25 A. Actual delivered DC input power is measured bus voltage times measured signed input current; the PV potential is never substituted for this value. Sensor/conditioning selection, calibrated gain/offset, a valid factory CRC and physical polarity/timing verification remain gates.

The selected worst-load-step case was rerun with a 25 ns native maximum timestep. The maximum individual-diode reverse voltage was approximately **1369.06 V**, compared with **1378.43 V** at 100 ns. Primary current was **52.13 Arms / 77.94 A peak**; the snubber dissipated approximately **34.93 W average / 273.56 W peak**, with **183.23 µJ** maximum captured pulse energy across the whole step interval. The raw input/output-power ratio was not mislabeled as steady efficiency: HV-capacitor storage was changing. An HV-only storage adjustment gave about 0.9515, before omitted physical device/core/winding/auxiliary losses. These historical diagnostics use the preserved `183bfe8` source plus explicit case overrides. Final release artifacts must be regenerated against the final source, and the 60 Arms winding/bank targets and 1400 V stress target remain unchanged.

The local LV current loop additionally receives filtered `PSFB_I_SENSE` on **PF0 / ADC1_IN10 / pin 12**, verified in ST Table 12 and the native symbol. It uses a declared **±60 A** conditioned feedback scenario and **55 A** software DC-current trip. The **80 A** primary AC cycle-current trip remains a separate fast hardware function. Since switching-current peaks can exceed the feedback span, the unselected sensor/conditioner must filter/scale without clipping those pulses. PF0 is not available for an HSE oscillator in this allocation.

Actual portable C LV voltage/current PI candidates run at 50 kHz. Their independent RK4 averaged-plant proof is [lv-sil/report.json](lv-sil/report.json), using the actual 10 µs controller input filter and a 20 µs delay. Four boost PV-voltage/current loops and the local PSFB 80 V/current loop are exercised under irradiance, curtailment, current-limit, quantization and fault conditions. The 420 V output is stiff and precharged; this is not cold-start or integrated switching/hardware proof.

Grid-driver enable is an actual hardware path: `VALID = GATE_ENABLE AND FAULT_N`, then **SN74LVC1G04DBVR** produces `DIS_A = DIS_B = NOT(VALID)`. The [TI primary datasheet](https://www.ti.com/lit/ds/symlink/sn74lvc1g04.pdf), pages 3 and 10, verifies DBV pins 1 NC, 2 A, 3 GND, 4 Y, 5 VCC and the inverter truth table. Pulldowns and DIS pullups preserve the disabled state when inputs disconnect; startup and fault timing still require physical validation.

The four SCT040 devices use separate external Kelvin-return nets `K_A`, `K_B`, `K_NA` and `K_NB`. Pin 2 is connected to that device's power-source pins 3–7 inside the package, as shown in the [ST datasheet](https://www.st.com/resource/en/datasheet/sct040h65g3-7.pdf), page 1. Driver VSS, local fast decoupling and gate pulldowns use the Kelvin pin; power copper uses the power-source pins. No external net-tie joins the two paths merely to satisfy routing. High-side bias returns follow their respective Kelvin nets; the shared low-bias input return remains `HV_DC_N`. The linear stage model does not resolve package/Kelvin parasitics.

Metal case 3 of each C6D10170H is cathode: the upper two rectifier cases are on `RECT_P`, while the lower cases are on `SEC_A` and `SEC_B`. A shared bare heatsink would short those switching nets. A future common thermal assembly requires appropriately rated insulating interfaces and reviewed creepage/thermal construction.

## Evidence and release boundary

Native ERC/DRC/connectivity, routed track counts, actual placement, source-to-pad mapping, ngspice time series/metrics, ELF identity and mechanical geometry are software evidence that can be reproduced locally. Their generated reports are retained under the corresponding directories. They must expose actual failures and partial results.

The full power PCB, finished magnetics, calibrated sensing, isolated auxiliary supplies, independent current shutdown, voltage clamps, precharge/discharge, grid disconnection, protective-earth arrangements, surge/EMI/leakage protections and measured thermal/grid behavior remain release gates wherever their actual implementation is absent or unverified. The commercial product's external 396 × 270 × 45 mm dimensions do not establish interior space or a qualified enclosure for these new boards.

This reference is suitable for reviewing real digital design artifacts and advancing engineering work. It is not approved for manufacture, energization or grid connection.
