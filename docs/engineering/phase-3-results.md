# Phase 3 functional firmware and board-test results

Recorded 2026-12-09 (Asia/Tehran). Consolidation branch: `stm32-functional-firmware`. Scope: BF3 functional firmware and a revision-bound physical test fixture for the supported STM32F030K6 sensor/control family.

## Delivered behavior

Phase 3 implements the software path from the accepted hardware contract to functional sensor/control sources, exact-target images, executable host evidence and pending board-test records. Final integrated acceptance with Phases 4 and 5 is recorded in the [consolidated report](phase-3-5-results.md). Physical execution and engineering approval remain open.

The original Phase 0 reference firmware remains a separate fixture. New pilot runs use version `BF3-1.0.0` and the reviewed engineering skill version 1.1.0. Hardware/model revision identity now includes the application version and nominal acquisition cadence; all source files are captured by the immutable accepted input bundle.

- **ADC acquisition:** hardware self-calibration at boot; 12-bit ascending scans with the longest 239.5-cycle sampling time; logical channel mapping follows the generated PA0/PA1 assignments, including reversed dual-channel maps. A portable transaction adapter waits for stop completion and clears EOC/EOS/OVR before restarting. Overrun/timeout never publishes an incomplete or preserved previous scan. Failed stop recovery enters the low-output fault handler.
- **Scaling/calibration:** rounded nominal 0/4095 -> 0/3300 mV conversion, optional measured two-point coefficients, explicit N/C flags and saturating interpolation. Coefficients remain in RAM and reset to nominal at boot. Nominal scaling does not measure VDDA or establish absolute analog accuracy.
- **Timing:** interrupt-driven 1 ms SysTick and fractional scheduling for every integer rate from 1 through 100 Hz. Wrapping counters, long stalls, missed scans and fractional remainder are tested. This is cooperative acquisition, without a hardware trigger/DMA; absolute cadence and jitter follow the HSI clock and need measurement.
- **UART:** nine-character raw frames preserve the accepted transport budget. Bounded LF/CRLF command parsing implements PING, STAT, GET, CAL, CLEAR, OUT and I2C. Overflow, interrupted/non-ASCII/malformed frames, hardware errors and TX oversubscription are visible faults. Whole-frame TX enqueue prevents partial replies from being silently accepted.
- **I2C:** single-master, bounded 8-bit register-pointer/repeated-start reads of 1–8 bytes. NACK, bus error, early STOP and a 5 ms transaction deadline are tested. Conservative standard-mode timing derives from RM0360. The driver resets its peripheral/releases open-drain pins on errors; it does not claim that a physically stuck slave has recovered, or decode an unspecified sensor.
- **Logic control:** default low, explicitly commanded renewable 1000 ms lease, fresh-channel and no-fault checks, low on reset/detected errors. SysTick independently expires the lease; the independent watchdog bounds a stalled main loop. There is no inferred actuator or threshold policy. Actual electrical/watchdog timing remains unmeasured.

The [firmware guide](../../engineering/pilot-firmware/README.md) contains exact command grammar, error bits, clock settings, scaling assumptions, build commands and operator limits. Register behavior was checked against [ST RM0360 Rev 5](https://www.st.com/resource/en/reference_manual/DM00091010.pdf) and the target memory/pin/oscillator boundary against [ST DS9773 Rev 5](https://www.st.com/resource/en/datasheet/stm32f030k6.pdf).

## Software verification

The same portable C source used by the target runs under AddressSanitizer and UndefinedBehaviorSanitizer with the installed Apple Clang 21 compiler. More than 104,000 assertions cover all 4096 raw codes, all 100 supported rates, fractional timing, wraparound, long stalls, stale samples, leases, calibration rejection, atomic TX queue wrap/overflow, ADC overrun/restart, stuck-stop recovery and I2C faults. A deterministic 100,000-byte hostile UART stream checks parser bounds.

The target builds with pinned Arm GCC 16.2.0 and libopencm3 revision `a3977e14519e4cff8d1feb96445655465797908b`. Two clean source/generated/build directories must produce byte-identical ELF, BIN and HEX images. HEX is independently converted back to BIN. Checks validate Cortex-M0 attributes, reset/SysTick/fault vectors, initialized data load bounds, ADC storage, RAM/BSS ordering and remaining stack capacity. The linker reserves at least 1024 bytes; the conservative sum of nonrecursive application C frames plus 256 bytes for compiler helpers/exception entry must fit the actual remaining stack reserve. Physical stack high-water usage is still open.

A separate real build exercises two logical channels with PA1/PA0 reversed, PB1 control, 115200 baud and 37 Hz fractional cadence. Numerical requirement coverage rejects missing host execution, differing images or an unsupported stack bound. Target builds and portable tests do not establish silicon register behavior or board operation.

Independent review found and corrected stale ADC EOC recovery, long-stall missed-count arithmetic, whitespace bypasses of capture command flags, development/custom evidence relabeling and a baud-insensitive I2C response criterion. Regressions preserve these fixes. The I2C physical response window now includes the internal bus deadline, full queue/reply wire time and a margin; the internal 5 ms bus deadline is not confused with UART delivery latency.

## Physical test fixture and evidence

Each package contains `bench/BRINGUP.md`, a model-derived test-point map, schema, and distinct pending `development_board.record.json` and `custom_pcb.record.json`. Proposed numerical criteria cover rail/current, startup/control/fault/lease behavior, serial errors, sensor reads/NACK, SWD, watchdog, cadence and calibrated ADC residuals. The 50 mV residual is a proposed functional bring-up criterion, not product accuracy qualification.

Records bind the board kind, actual unit serial, design revision, firmware hash, operator, instruments, calibration points and mandatory numerical tests. A scoped evidence manifest must match those identities and exact observations/calibration values and hash-check its raw files. Embedded UART capture identity is checked too. Relabeling development evidence cannot establish custom-PCB operation; changed limits or omitted tests require a new reviewed fixture.

The POSIX serial capture tool stores raw bytes, timed lines, matched command replies, frame/rate summaries and unit/revision/image identity. It records observations only. A pseudo-terminal test exercises capture and hash preservation without presenting simulated data as a physical measurement. OUT/I2C bench commands require explicit capture options; commands are normalized before those checks.

The local USB inventory returned no visible USB targets/probes. Serial devices present were system/Bluetooth ports. No probe was programmed, no board measurement was invented, and both physical test classes remain pending. Hardware qualification can continue with the generated fixture when an identified exact-target board and instruments are available.

## Final integrated acceptance

The [Phases 3–5 acceptance report](phase-3-5-results.md) records the final real two-prompt worker run, exact revision/package hashes and all regression results. Both prototypes passed native, simulation, functional firmware, FreeCAD/CAM and pending-review archive checks. Each has 11 executable requirements passed and one physical requirement pending. The final evaluation passed all 32 benchmark cases/96 assessments and independently audited both ZIPs. Full service regression: 142 tests passed; TypeScript: 77; reference checks: eight. Physical measurements and human approval remain open.
