> Historical pre-rewrite document. Current product: [standalone plan](../plan.md) and [runtime](../runtime.md). Commands and UI names below describe the archived implementation.

# Hardware-free PIR mirror controller

The Board Factory workbench includes a PIR mirror controller under **Simulation → PIR controller simulation**. Choose a preset or edit the timing and input states, run the policy, and export a relay trace as JSON. The browser runs locally with no engineering service connection.

## Run the engineering verification

Use the existing Board Factory engineering environment with KiCad, ngspice, FreeCAD, GNU Arm Embedded and a native Clang compiler. The Cortex-M0 emulator uses Unicorn 2.1.4. Install it project-locally once if it is missing. Run from the repository root with a new output directory in a terminal that allows Unicorn's JIT.

```sh
.venv-engineering/bin/python -m pip install --target .tools/pir-unicorn unicorn==2.1.4
npm run engineering:pir:verify -- --output-dir dist/engineering/pir-virtual
```

The runner writes `pir-virtual-review.zip` and verifies each packaged entry against its SHA-256 manifest. The virtual review gates use an automated test identity. Engineering approval and physical testing remain pending.

## Verification stages

1. **Carrier.** Generate the 86 × 58 mm, two-layer STM32F030K6 carrier through the reviewed engineering API. Check the KiCad schematic and layout, drill and fabrication artifact readback, the PIR input on PA0, and the logic output on PB0. The regulated 5 V carrier review archive includes schematics, Gerbers, drills, BOM, placement data and mechanical evidence.
2. **Firmware and policy.** Build and independently reproduce the standalone PIR ELF, BIN and HEX against the verified carrier pin contract. Native C tests cover timing and fault behavior. Compare the C and TypeScript output transitions for the four browser presets. The standalone images are alongside the review archive, whose own firmware remains the BF3 engineering baseline.
3. **Analog, Cortex-M0 and load.** Sample a native ngspice waveform from the carrier input, convert the 1 ms samples into ADC counts, and feed the linked ARM executable running under Unicorn. Compare its GPIO transitions with the host C policy. A short pulse remains below the low threshold and a valid motion pulse produces an 800 ms output. Replay the ARM output into an ideal switch and a 220 V RMS, 50 Hz resistive-load model. Compare voltage, current, power and energy with closed-form expectations. Five independent load fixtures also cover an AC interruption and a separate control supply interruption. The ARM emulator additionally checks startup, maximum on-time, invalid ADC data, stopped main-loop availability, and ADC overrun.
4. **CAD handoff and assistant access.** Export connectivity from the carrier schematic using native KiCad. Check the modeled Altium Protel handoff against the source netlist and verify that a moved pin fails. A real, local read-only MCP session serves the verified source archive over stdio. The test checks tool discovery, connectivity queries, archive hash enforcement and input bounds.

The bundle contains the original reports and replay inputs. Start at `pir-virtual-evidence.json` for the index, `carrier/pir-board-review.zip` for the native board files, and `firmware/pir-firmware-evidence.json` for the Arm build and host tests. Use `analog-chain/analog-chain-evidence.json` for the sampled input and relay timing, `altium-handoff/report.json` for CAD handoff checks, and `mcp-evidence.json` for the local MCP protocol tests.

A one-off controller trace can also be generated from a preset or an input JSON document.

```sh
npm run engineering:pir:controller -- restart restart-trace.json
```

## Evidence scope

The PCB, BOM and Gerber files describe the low-voltage carrier. Unicorn executes the linked Cortex-M0 instructions with modeled ADC, SysTick, GPIO and watchdog registers. The software load model uses mathematical switching and a representative resistive load. Physical operation, mains isolation, switching hardware characteristics and safety qualification require hardware evidence. The Altium Designer and Claude Desktop live session and an LTspice cross-check are pending. The local CAD and circuit stages use KiCad and ngspice.
