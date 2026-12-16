# Independent NEO-inspired microinverter engineering reference

The new `neo-independent-2500` project implements an independent modular design candidate from the supplied PDF requirements. It is separate from the unchanged Growatt document study. The terminal-level source describes the commercial product; its internal circuit, parts and PCB were not supplied. No commercial internal layout or licensed TI reference CAD is reused here.

The [architecture](../../engineering/projects/neo-reference/architecture.md), [specification](../../engineering/projects/neo-reference/specification.json), [component evidence](../../engineering/projects/neo-reference/component-evidence.json) and [requirements matrix](../../engineering/projects/neo-reference/requirements.json) are the engineering basis for the CAD, simulation, firmware and mechanical outputs. The source PDF remains bound by SHA-256 `5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb`.

## Concrete design choices

The reference has four synchronous MPPT boost channels feeding an 80 V common primary bus, one isolated phase-shifted full bridge with a 4:40 candidate transformer, a 420 V secondary link, and a full H-bridge/LCL grid-output candidate. The frequencies are 250 kHz, 100 kHz and 40 kHz respectively. Two STM32G474VET6 controllers serve separate primary/secondary domains. There are five native board designs: two controller boards and three power-module designs, with the single-channel boost card instantiated four times.

Candidate active parts are selected from primary manufacturer datasheets: Infineon IPT034N15NM6 for the LV boost/primary bridge switches; TI UCC27211ADRMR LV gate drivers; ST SCT040H65G3-7 inverter switches and Wolfspeed C6D10170H 1700 V rectifiers; TI UCC21520DWR isolated gate drivers, ISO7742FDWR telemetry/permit isolation, TLV75533PDBVR local regulators, SN74LVC08APWR permit gating and SN74LVC1G04DBVR grid-disable inversion. The TDK E65/32/27 N87 core is a sourced geometry candidate; a finished transformer is not selected. Exact pin functions and explicit CAD pin-group remapping are recorded in the component evidence. The MCU pin map is maintained in the actual CAD source contract.

The two controller layouts use 120 × 85 mm, four-layer boards. Their signal/auxiliary interfaces are domain referenced; they are not raw high-voltage sense inputs. The power boards contain actual independent device/net connections and placement/routing attempts. Their generated ERC/DRC and connectivity reports determine their actual native status; a controller routing result cannot stand in for a qualified power layout.

## Quantitative design boundaries

The 2.5 kW value is an upper target. At four equal 16 V / 18 A inputs, the explicit 0.902776 cascade-efficiency budget allows about 1040 W. At 20 V it allows about 1300 W, and at 30 V about 1950 W. The budget reaches 2.5 kW at approximately 38.462 V per input, assuming all four supply 18 A. Firmware uses the slightly more conservative 0.900 upper request-permission factor; it does not measure available PV power. Both efficiencies are assumptions requiring model and physical evidence; any observed switched-model efficiency is reported separately.

The output current ceiling is 11.36 Arms and the apparent-power ceiling is 2500 VA. At PF 0.8 that gives at most 2000 W before other limitations. The independent operating-grid candidate is 180–260 Vrms; the source's 260–275 V endpoint is explicitly unmet by this 420 V / 0.95-modulation candidate. The stage simulation set includes 220, 230 and 240 V at 50/60 Hz. Configured supervisory frequency windows are new candidate choices, not country grid approvals.

The main local arithmetic checks include:

- Boost ripple of about 1.702 A peak-to-peak at the worst nominal-bus operating point, against an unqualified 25 A magnetic saturation target.
- PSFB hot/ripple/input required effective duty of about 0.58351, using the final 10:1 secondary/primary turns ratio. At the declared 0.8 µH leakage corner and approximately 71.228 A primary peak budget, current-reversal duty loss is about 0.30030; the required phase command is about 0.88381 against a 0.94 ceiling. Adding timing reserves gives total period utilization about 0.94381 against unity. Command, effective duty and total period utilization are distinct.
- Transformer flux of about 0.10397 T using 88 V, 100 kHz, four primary turns and the sourced 529 mm² minimum core area; construction, leakage and thermal behavior remain open.
- DC-link stored energy of 82.908 J and a conservative 50 Hz normal-bus range of approximately 404.587–435.284 V, using a declared inverter-loss/ripple budget.
- Grid modulation of approximately 0.94589 at 260 Vrms with a 15 V peak filter/control reserve; the 275 V source endpoint exceeds the declared limit.
- Ideal LCL resonance of about 6000.93 Hz for 1 mH / 2.2 µF / 0.47 mH, before grid/control interaction.

These checks are reproducible design calculations. They do not establish component hot-current performance, actual switching loss, transformer construction, stability or a working 2.5 kW prototype.

## What each output can establish

The native CAD output can establish editable circuit connections, selected package/pin assignments, actual board outlines, placement and routed connectivity, with the real ERC/DRC outcomes retained. Power-stage partial routing or unselected magnetic/bias/protection components remain visible. The schematic is more than a document-only block map, while its unverified portions remain candidates.

The ngspice output can establish actual stage-level transient behavior of the declared ideal-switch/linear-transformer models, parameter sweeps, raw CSV waveforms, plots and negative/fault scenarios. Stiff stage boundaries are explicit. Neither a regulated waveform nor a passed numerical criterion proves the proposed efficiency budgets or device-accurate whole-product performance.

The firmware output can establish the actual ARM target, independently tested portable supervisory logic, bounded derating, fault/permit/timeout behavior and inert reset outputs. Actual peripheral-source implementation and portable PLL/current-loop candidates are assessed separately from commissioning, calibration and hardware timing evidence. The images do not operate a grid-connected power stage.

The mechanical output can establish native board/package geometry, footprint-to-model transforms, declared placement/access constraints and any reported interference checks. The original PDF's exterior dimensions do not prove this independent assembly's interior fit, insulation construction, thermal paths, heatsink or IP67 behavior.

The requirements matrix names the individual requirements and their verification methods. Generated acceptance reports and manifests provide the actual result for each artifact, rather than changing all requirements into a general completed flag. Source hashes and relative paths bind the artifacts to the current design basis.

## Actual iteration and input-power measurement

The switching study exposed a real component failure: approximately 1248 V across an individual 1200 V diode at the 100 ms nominal-leakage corner, and approximately 1318 V in an earlier load-step case. Stronger RC alternatives reduced ringing but cost approximately 98–216 W in the modeled resistor. The revised 1700 V Wolfspeed device initially retained 150 Ω / 220 pF, but real high-LV/tolerance scenarios still exceeded the unchanged 1400 V target. A measured bounded comparison selected **330 Ω / 330 pF**. Its focused 25 ns worst-load-step run reached **1369.06 V**, **52.13 Arms / 77.94 A peak**, and **34.93 W average / 273.56 W peak** snubber loss. Maximum captured pulse energy was **183.23 µJ**. Storage-energy change was separated from input/output power rather than mislabeled as steady efficiency. Final-source fresh runs and actual pulse/thermal part selection remain required. Historical failures and source snapshots are preserved.

The isolated-stage efficiency assumption is now 0.94; the full cascade assumption is 0.902776 and the firmware availability cap is 0.900. These remain conditional design budgets. Actual resistor loss, hot MOSFET conduction, rectifier drops, transformer/winding loss and unmodeled switching/auxiliary losses must all be included before a physical efficiency claim.

The HV control interface includes `DC_I_SENSE` on PC1 / ADC1_IN7 / pin 16. The conditioned bipolar scenario is 0–3.3 V with 1.65 V zero and ±25 A range. Delivered DC power is measured bus voltage times signed input current, not the available PV-power ceiling. The analog front end, factory CRC-valid calibration and physical polarity/timing checks remain required.

The local LV input adds `PSFB_I_SENSE` on PF0 / ADC1_IN10 / pin 12. Its filtered feedback range is ±60 A with a 55 A software DC-current trip; the separate 80 A primary AC cycle-current trip remains a fast hardware requirement. Sensor pulse headroom/filtering must prevent clipping and corrupting the average. Actual 50 kHz C LV boost-voltage/current and PSFB bus/current PI candidates are tested in [the independent averaged-plant SIL report](../../engineering/projects/neo-reference/lv-sil/report.json), including the 10 µs input filter and 20 µs delay. The HV bus is precharged/stiff; physical startup and integrated switching control remain unproved.

The actual grid enable path uses an AND-valid signal followed by a SN74LVC1G04DBVR inverter to default-HIGH DIS pins. The SCT040 driver-source pins also use separate Kelvin-return nets instead of sharing the power-copper net; source connectivity is intrinsic inside each package. Native net/route checks must respect this four-terminal device model, with physical timing/parasitic validation still required.

## Critical unfinished engineering

The UCC27211 driver's HB rating is 120 V. A 105 V switch-node excursion plus 12 V bootstrap bias reaches 117 V; the margin must be verified from actual ringing and clamp behavior. The MOSFET's higher voltage rating does not cover the driver.

The final transformer secondary pulse can approach 826 V at the normal LV maximum, or 880 V at the LV trip threshold, before ringing. Actual native reverse stress exceeded the former 1200 V candidate, so a sourced 1700 V TO-247-2 device replaces it with a 1400 V model target. Fresh all-corner simulations with the new forward-drop/capacitance assumptions are required; the earlier failed traces remain visible. The revised model evaluates 0.8 µH primary-referred leakage with ratio-dependent current rather than relying on an unproved 0.1 µH construction. Primary RMS current, hot on-resistance and copper loss remain important constraints even when duty/voltage arithmetic fits.

The sourced E65/32/27 core and single-set B66388B1000T001 coil-former geometry permit an explicit bare-copper window calculation: four primary turns at 12 mm² and forty secondary turns at 2 mm² occupy about 30.05% of the 426 mm² window. These conductor areas and 60/10 Arms winding targets are analytical choices. Actual litz packing, insulation, interleaving, leakage, terminals, loss and temperature are not qualified by that calculation.

Every high-side gate-driver supply must float with the corresponding Kelvin/source node. Actual isolated bias rails, conditioned voltage/current/temperature measurements, independent hardware shutdown, precharge/discharge, grid relays and line/neutral disconnection, protective-earth construction, surge/EMI/leakage protections and applicable insulation distances require complete circuits and verification wherever absent. `HV_DC_N`, switching return `H_B`, grid neutral and PE are distinct interfaces. The cathode metal cases of the four rectifiers also occupy different switching nets; a shared bare heatsink would short them, so an actual thermal assembly requires rated electrical isolation.

Finished magnetics require wire/foil/litz, bobbin, insulation, leakage/capacitance, hot-current, saturation, loss and thermal evidence. High-current PCB copper/stackup, switching loops, Kelvin paths and thermal interfaces require independent design review and measurements. A value-only passive or placeholder magnetic footprint is not a procurement-ready BOM item. The original 17.5 A / 400 V category III/2 terminal candidate is also insufficient for several actual power ports; contact-current, voltage/category and busbar/cable redesign must be explicit.

Physical efficiency, thermal operation, insulation, EMI/surge, anti-islanding/grid behavior and enclosure qualification need actual hardware and appropriate measured evidence. All manufacturing, energization and grid-connection approval fields remain false until those gates are resolved.

## Primary technical sources

- [STM32G474 datasheet](https://www.st.com/resource/en/datasheet/stm32g474ve.pdf) and [ST AN5093 hardware recommendations](https://www.st.com/resource/en/application_note/an5093-getting-started-with-stm32g4-series--hardware-development-boards-stmicroelectronics.pdf).
- [IPT034N15NM6 datasheet](https://www.infineon.com/assets/row/public/documents/24/49/infineon-ipt034n15nm6-datasheet-en.pdf), including separate gate-charge and output-charge quantities.
- [UCC27211A](https://www.ti.com/lit/ds/symlink/ucc27211a.pdf) and [UCC21520](https://www.ti.com/lit/ds/symlink/ucc21520.pdf) gate-driver pin, bias and timing requirements.
- [SCT040H65G3-7](https://www.st.com/resource/en/datasheet/sct040h65g3-7.pdf) and [C6D10170H](https://assets.wolfspeed.com/uploads/2024/02/Wolfspeed_C6D10170H_data_sheet.pdf) electrical/package limits.
- [ISO7742](https://www.ti.com/lit/ds/symlink/iso7742.pdf), [TLV755P](https://www.ti.com/lit/ds/symlink/tlv755p.pdf) and [SN74LVC08A](https://www.ti.com/lit/ds/symlink/sn74lvc08a.pdf) and [SN74LVC1G04](https://www.ti.com/lit/ds/symlink/sn74lvc1g04.pdf) interface/support-component facts.
- [TDK E65/32/27 core data](https://www.tdk-electronics.tdk.com/inf/80/db/fer/e_65_32_27.pdf) and [TI PSFB leakage/duty/ZVS discussion](https://www.ti.com/document-viewer/lit/html/SLUP414).
