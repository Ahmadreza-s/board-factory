# BF3 functional STM32 sensor/control firmware

Version `BF3-1.0.0` targets STM32F030K6T6TR only (Cortex-M0, 32 KiB flash, 4 KiB RAM). `hardware.h` is generated from the accepted board model, including GPIO alternate functions, physical-to-logical ADC channel assignment, UART baud and acquisition rate. The reference fixture's original Phase 0 firmware remains independent.

## Acquisition and timing

Startup uses internal HSI8 for CPU/UART/I2C and HSI14 for the ADC. ADC hardware calibration runs with the ADC disabled, then ascending 12-bit scans use the longest 239.5-cycle sampling time. Logical channels are mapped from their generated hardware assignments, so swapping PA0 and PA1 preserves channel identity. Conversions have a 2 ms deadline; overrun/timeout invalidates samples and forces control low. This is a cooperative sampling implementation, without DMA or a hardware trigger. UART or I2C service can delay acquisition; the scheduler reports missed deadlines and prevents them from being reported as successful periodic sampling.

An interrupt-driven 1 ms SysTick and fractional phase accumulator support every integer rate from 1 through 100 Hz without integer-period drift. At 37 Hz, intervals alternate between 27 and 28 nominal milliseconds. Absolute timing follows HSI tolerance, including temperature; UART interoperability and actual acquisition jitter remain physical tests. Nominal UART divider errors are reported in the generated hardware contract. No temperature-wide serial accuracy claim is made.

Per-channel streaming remains exactly nine 8N1 characters: `A0 0800\r\n` (a four-digit uppercase hex raw ADC code). The accepted transport rule reserves at least 20% of nominal UART bandwidth. A bounded 255-byte usable TX queue also carries command replies; host software sends one command and waits for its reply. Oversubscription is detected, increments dropped-frame count and forces control low. It does not silently slow the configured acquisition rate.

## UART commands

Commands are case-sensitive ASCII terminated by LF or CRLF, at most 63 bytes excluding terminators. Decimal arguments have no sign. I2C address/register arguments are hexadecimal without `0x`. Malformed, overlong, non-ASCII and interrupted (>250 ms) lines are drained to LF and latch a protocol fault. Command replies can be interleaved with complete raw telemetry frames.

- `PING` -> `OK BF3`.
- `STAT` -> `S ff ssssssss mmmmmmmm dddddddd o`: hexadecimal fault mask, successful scan count, missed scans, dropped TX frames, then decimal output state.
- `GET 0` (or `GET 1` when present) -> `V0 raw_decimal millivolts N` or `C`. N means nominal scaling; C means operator-supplied calibration coefficients. GET is the latest sample; check STAT/cadence and freshness separately.
- `CAL ch rawLow rawHigh mVLow mVHigh` installs a volatile two-point calibration. Counts must be in 0–4095 with span >=256; voltages must increase within 0–3300 mV. Scaling rounds to nearest millivolt and saturates at the calibration endpoints. It never writes flash. A reset restores nominal 0/4095 -> 0/3300 mV. This is not a measurement of actual VDDA or a certified calibration.
- `OUT 0` turns the logic output off. `OUT 1` requires all channels fresh and no fault, and grants a renewable 1000 ms lease. There is no automatic threshold/actuator policy. A 1 s lease prevents an abandoned host command from leaving output high. Sample freshness is two nominal sample periods; the SysTick interrupt separately expires the lease even while a main-loop transaction waits.
- `CLEAR` clears latched application faults and leaves output low. It cannot create a fresh sample or repair hardware.
- `I2C aa rr n` performs a single-master write of one 8-bit register pointer followed by a repeated-start read of 1–8 bytes. `I2C 48 00 2` returns `I xx yy` on success or `ERR I2C n` (1=NACK, 2=bus/early STOP, 3=5 ms transaction timeout). Review the sensor datasheet before choosing a pointer: this generic transport does not decode a particular sensor, probe the bus at startup, or support arbitrary register writes. Executing a sensor transaction turns control off.

Fault bits: 01 ADC, 02 missed timing, 04 UART hardware error, 08 TX overflow, 10 I2C error, 20 protocol (hex). An invalid command responds `ERR CMD`; discarded frames respond `ERR FRAME`; missing samples respond `ERR SAMPLE`; a refused output lease responds `ERR UNSAFE`. Faults latch until CLEAR/reset. OUT 0 remains available during a fault. Reset, startup, fault handlers and the board's 10 kOhm pull-down default control low. This is a logic-level bench controller, not an actuator safety system.

## I2C and watchdog register settings

I2C1 uses HSI8 with analog filter enabled, digital filter zero, stretching allowed, and `TIMINGR=0x10421317`: PRESC=1, SCLDEL=4, SDADEL=2, SCLH=19, SCLL=23. This derives from RM0360 Rev 5 Table 75 with deliberately longer 5 us high/6 us low periods. Before adding synchronization/rise/fall delays, the fast +5% HSI bound gives <=95.455 kHz; actual bus rate is lower. The profile's 100 kHz denotes standard-mode maximum. The register adapter resets the peripheral and releases open-drain pins on errors; it does not claim that nine-pulse recovery or a physically stuck slave has been repaired. Inspect external module pull-ups and stay within the modeled 100 pF bus budget.

The independent watchdog uses LSI, prescaler 32 and reload 624 (about 0.5 s at nominal 40 kHz). The main loop feeds it only after time advances. A stalled CPU, disabled interrupts or failed fault handler does not receive intentional feeds. Actual watchdog reset latency depends on LSI and remains a physical test. Starting debugger sessions must account for watchdog behavior; programming is never run by generation.

## Build and verification

The generation stage executes `test_host.c` against the same `bf_app.c`/`bf_i2c.c` under AddressSanitizer and UndefinedBehaviorSanitizer. Tests cover stop/clear/restart recovery after ADC overrun without reusing stale EOC data, every raw ADC code, every supported sample rate, wraparound, stale data, control leases, calibration rejection, hostile UART input and NACK/bus/stuck/early-STOP I2C injection. These tests exercise portable logic and transport decisions, not STM32 register silicon.

`test_registers.c` also runs the actual `main.c` register adapter on the host with the generated pin map, pinned register macros and a shadow register model. It checks startup settings, ADC ordering through UART telemetry, UART framing faults, I2C repeated-start and NACK recovery, ADC overrun recovery, SysTick lease expiry and watchdog feed decisions. The output is `firmware/register-simulation/results.json`. The model uses immediate clock and conversion readiness, discrete 1 ms ticks and an always-ready UART transmitter. Board-level electrical behavior, peripheral timing, watchdog reset and interrupt ordering remain physical validation items.

CMake uses pinned Arm GCC/libopencm3 headers, strict warnings, the exact memory linker script, compiler stack-usage reports and normalized debug/source paths. Two separate clean source/generated/build directories must yield byte-identical ELF, BIN and HEX images. HEX is independently converted back to BIN. Checks validate the exact CPU, initial stack, reset and SysTick/fault vectors, initialized data load image, ADC storage and BSS/RAM bounds. The linker reserves >=1024 bytes for stack. A conservative sum of all nonrecursive application C stack frames plus 256 bytes for compiler helpers and exception entry must fit the actual remaining RAM stack reserve; physical stack high-water measurements remain pending. A matching image build does not prove execution on hardware.

In the repository, `npm run engineering:firmware -- --output <new-empty-directory>` runs this stage alone. Add `--dual --swap-adc --rate 37` to exercise reversed physical ADC channels, PB1 control, 115200 baud and fractional timing. A full prompt run includes the same checks and native hardware/simulation evidence.

`bench/BRINGUP.md`, test-points.json and separate pending development/custom board records accompany each generated image. From an extracted package root, a physical capture can be made with:

```sh
python3 firmware/source/serial_capture.py --port /dev/cu.example --baud 9600 --seconds 60 --output bench/unit-001-capture --board-kind custom_pcb --unit-serial unit-001 --contract firmware/hardware-contract.json --firmware firmware/application.bin
```

The capture stores raw UART bytes, timed transcripts, frame/rate summaries, unit/revision identity and firmware hash. It labels these as observations, never a physical pass. Recording CAL or OUT/I2C bench commands is explicit; OUT 1 needs `--allow-output`, and I2C reads need `--allow-i2c`. The capture does not repeatedly renew leases. Validate a filled record with the repository command `npm run engineering:bench:validate -- --design <design.json> --firmware <application.bin> --record <custom_pcb.record.json>`. Evidence paths are relative to the record's directory and their file hashes must match. Mandatory tests, calibration channels, limits, design and firmware identity cannot be omitted or altered to obtain a pass.

## Primary register and electrical references

- [ST RM0360 Rev 5, May 2023](https://www.st.com/resource/en/reference_manual/DM00091010.pdf), RCC clock selection, ADC calibration/scan/overrun, IWDG, I2C master transfers/Table 75 and USART flags. Retrieved PDF SHA-256: `8749c76ba5e55bfbc50318440a84b8da8f96ae31bcd6e0a0a8b8b8804ca1a13c`.
- [ST DS9773 Rev 5](https://www.st.com/resource/en/datasheet/stm32f030k6.pdf), exact device memory/pinout, ADC and internal oscillator electrical limits.
- The libopencm3 register headers use the source revision pinned in engineering/toolchain.lock.json. No generated OpenAI content is treated as an electrical specification.

Physical result entries reference a scoped JSON evidence manifest conforming to `bench/evidence.schema.json`. Its identity must match board kind, unit serial, design revision and firmware SHA-256. Its observation/calibration values and instrument IDs must exactly match the record, and its raw file list must hash-check within the evidence directory. If a raw file is a structured UART capture, its embedded identity must also match. Hashing an unrelated file or relabeling development-board evidence cannot qualify a custom PCB. No measured evidence manifest is invented during generation.
