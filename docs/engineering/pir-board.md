# Virtual PIR low-voltage interface

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

The virtual PIR demo uses a two-layer STM32F030K6 carrier. The carrier accepts a modeled PIR signal and exposes a low-voltage logic output. The existing Board Factory pilot produces its native KiCad layout, ngspice checks, BF3 firmware, FreeCAD enclosure, CAM files, and verification package.

```sh
.venv-engineering/bin/python scripts/engineering/run_pir_board.py \
  --output dist/engineering/pir-board-demo
```

Use a new output directory. Set `BOARD_FACTORY_PYTHON3_12` to the verified Python toolchain executable if another installation takes precedence on the host. The command records the native run, verifies the exact review ZIP, and creates a separate JSON report, ngspice deck, waveform, and solver log. It exercises generation and export approval using the virtual test runner identity.

The native netlist and shared pin contract establish the input route from J6.2 through R8 to ADC0 on PA0, with C8 to the local ground. The output follows PB0 through R6 to J5.2, with R7 providing the existing schematic pull-down. J5.3 and J6.3 share the low-voltage ground in the model. The supplementary transient uses separately driven ideal PIR and GPIO stimuli. It measures the filtered short pulse, the longer motion pulse, and the logic output with a modeled 10 kΩ load. The report compares those traces with independent RC and voltage-divider predictions.

The firmware in the native ZIP provides BF3 ADC telemetry and leased output control. Build the standalone PIR policy image for the same verified carrier with:

```sh
.venv-engineering/bin/python scripts/engineering/build_pir_board_firmware.py \
  --carrier-review dist/engineering/pir-board-demo/pir-board-review.zip \
  --output dist/engineering/pir-policy-demo
```

The command runs the C policy under AddressSanitizer and UndefinedBehaviorSanitizer, then compares ELF, BIN, and HEX images from two clean Cortex-M0 builds. The evidence binds the images to the carrier ZIP SHA-256, native schematic and generated pin contract. It also checks the reset, fault and SysTick vectors, stack reserve, and Intel HEX readback. The standalone image begins at `0x08000000`. The carrier review ZIP retains its BF3 image.

The policy has a 500 ms power-up wait, 50 ms motion confirmation, an 800 ms hold from the latest confirmed rising motion, and a hard 1,800 ms limit per continuous activation. A sampled low can arm the policy when the warm-up ends. The hard limit requires a fresh low on a subsequent sample. A steady high does not extend an existing hold. The standalone adapter samples the ADC every millisecond. Its nominal 3.3 V ADC reference maps about 0–0.8 V to low and 2.0–3.0 V to high. Intermediate samples cancel pending confirmation. A sample above the modeled valid range drops the output and requires a fresh low.

The output starts low. The SysTick handler enforces the active-time limit and drops the GPIO after a 10 ms lapse in output service. The watchdog is serviced after each completed sample and the fault handler drives PB0 low. The firmware configures the ADC post-calibration delay in accordance with the MCU reference manual. The carrier scope is regulated 5 V input and logic-level signals. Physical verification of the signal levels, watchdog, and timing is pending. [STM32F030 reference manual, section 13.4.4](https://www.st.com/resource/en/reference_manual/dm00091010-stm32f030x4-x6-x8-xc-and-stm32f070x6-xb-advanced-arm-based-32-bit-mcus-stmicroelectronics.pdf#page=187)

The command also produces the native host replay executable. Provide strictly increasing event times in milliseconds and a signal code per line. Codes are 0 for low, 1 for high, 2 for power off, 3 for intermediate and 4 for invalid. The input starts powered off. The output lists its transitions as a time and a new level.

```sh
printf '0 0\n501 1\n552 0\n' |
  dist/engineering/pir-policy-demo/pir-policy-replay 1400
```
