"""Run the linked PIR firmware's Cortex-M0 instructions in a bounded STM32F0 model."""

import argparse
import csv
import hashlib
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FLASH, FLASH_SIZE = 0x08000000, 32 * 1024
RAM, RAM_SIZE = 0x20000000, 4 * 1024
RETURN = FLASH + FLASH_SIZE - 2
RCC = 0x40021000
ADC = 0x40012400
IWDG = 0x40003000
GPIOA, GPIOB = 0x48000000, 0x48000400
SYSTICK = 0xE000E010
LOW, HIGH, AMBIGUOUS, INVALID = 0, 3300, 1600, 4000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def flash_image(elf):
    """Use exactly the file-backed PT_LOAD data at physical STM32 flash addresses."""
    require(
        len(elf) >= 52 and elf[:7] == b"\x7fELF\x01\x01\x01",
        "Expected a little-endian ELF32",
    )
    kind, machine, _, entry, offset, _ = struct.unpack_from("<HHIIII", elf, 16)
    size, count = struct.unpack_from("<HH", elf, 42)
    require(
        kind == 2 and machine == 40 and size == 32, "Expected a linked ARM executable"
    )
    require(offset + size * count <= len(elf), "Truncated ELF program headers")
    image = bytearray(b"\xff" * FLASH_SIZE)
    segments = []
    for index in range(count):
        p_kind, start, _, address, length, _, flags, _ = struct.unpack_from(
            "<8I", elf, offset + index * size
        )
        if p_kind != 1 or not length:
            continue
        end = address + length
        require(
            FLASH <= address < end <= RETURN and start + length <= len(elf),
            "File-backed ELF data escapes flash",
        )
        require(
            all(end <= low or address >= high for low, high, _ in segments),
            "Overlapping file-backed ELF data",
        )
        segments.append((address, end, flags))
        image[address - FLASH : end - FLASH] = elf[start : start + length]
    require(
        any(low == FLASH and high >= FLASH + 64 for low, high, _ in segments),
        "Missing flash vector table",
    )
    stack, reset, fault = struct.unpack_from("<III", image)
    systick = struct.unpack_from("<I", image, 60)[0]
    require(
        stack == RAM + RAM_SIZE and (entry & ~1) == (reset & ~1),
        "Invalid Cortex-M0 stack or linked reset vector",
    )
    for vector in (reset, fault, systick):
        require(
            vector & 1
            and any(
                low <= vector - 1 < high and flags & 1 for low, high, flags in segments
            ),
            "Handler has no executable Thumb address in flash",
        )
    return bytes(image), stack, reset, fault, systick


class Stm32Model:
    """Only the registers used by this target. All clock readiness is idealized."""

    def __init__(self, linked):
        import unicorn as uc
        from unicorn import arm_const

        image, stack, reset, self.fault, self.systick = linked
        self.arm = arm_const
        self.cpu = uc.Uc(uc.UC_ARCH_ARM, uc.UC_MODE_THUMB | uc.UC_MODE_MCLASS)
        self.cpu.ctl_set_cpu_model(arm_const.UC_CPU_ARM_CORTEX_M0)
        self.cpu.mem_map(FLASH, FLASH_SIZE)
        self.cpu.mem_write(FLASH, image)
        self.cpu.mem_protect(FLASH, FLASH_SIZE, uc.UC_PROT_READ | uc.UC_PROT_EXEC)
        self.cpu.mem_map(RAM, RAM_SIZE)
        self.regs = {}
        self.now = self.sample = self.adc_reads = self.watchdog_feeds = (
            self.fault_count
        ) = 0
        self.inject_overrun = self.output = self.boot_output_clear = False
        self.transitions = []
        self.mmio = {
            address
            for base, offsets in (
                (RCC, (0, 4, 0x14, 0x18, 0x24, 0x34)),
                (ADC, (0, 8, 0xC, 0x10, 0x14, 0x28, 0x40)),
                (IWDG, (0, 4, 8, 0xC)),
                (GPIOA, (0,)),
                (GPIOB, (0, 0x18)),
                (SYSTICK, (0, 4, 8)),
            )
            for address in (base + offset for offset in offsets)
        }
        for page in sorted({address & ~0xFFF for address in self.mmio}):
            self.cpu.mem_map(page, 0x1000)
            self.cpu.hook_add(
                uc.UC_HOOK_MEM_READ, self.read, begin=page, end=page + 0xFFF
            )
            self.cpu.hook_add(
                uc.UC_HOOK_MEM_WRITE, self.write, begin=page, end=page + 0xFFF
            )
        self.cpu.hook_add(
            uc.UC_HOOK_CODE, self.record_fault, begin=self.fault - 1, end=self.fault - 1
        )
        self.cpu.reg_write(arm_const.UC_ARM_REG_SP, stack)
        self.cpu.emu_start(reset, RETURN, count=5000)
        require(
            not self.fault_count and self.regs.get(SYSTICK) == 7,
            "Firmware did not start its millisecond clock",
        )
        require(
            self.regs.get(SYSTICK + 4) == 7999, "Unexpected SysTick reload for 8 MHz"
        )
        require(
            self.regs.get(GPIOA, 0) & 3 == 3 and self.regs.get(GPIOB, 0) & 3 == 1,
            "PA0/PB0 GPIO mode mismatch",
        )
        require(
            self.regs.get(ADC + 0x28) == 1 and self.regs.get(ADC + 0x14) == 7,
            "Unexpected PA0 ADC settings",
        )
        require(
            self.regs.get(IWDG + 4) == 3 and self.regs.get(IWDG + 8) == 624,
            "Unexpected watchdog configuration",
        )
        require(
            self.watchdog_feeds == 1
            and self.boot_output_clear
            and not self.transitions,
            "Unsafe output or unexpected watchdog state during boot",
        )

    def record_fault(self, cpu, address, size, data):
        self.fault_count += 1

    def read(self, cpu, access, address, size, value, data):
        require(
            address in self.mmio and size == 4,
            f"Unmodeled MMIO read at 0x{address:x} ({size} bytes)",
        )
        read_back = self.regs.get(address, 0)
        if address == ADC + 0x40:
            require(self.regs.get(ADC, 0) & 4, "Firmware read ADC before EOC")
            self.adc_reads += 1
            self.regs[ADC] &= ~4
        cpu.mem_write(address, struct.pack("<I", read_back))

    def write(self, cpu, access, address, size, value, data):
        require(
            address in self.mmio and size == 4,
            f"Unmodeled MMIO write at 0x{address:x} ({size} bytes)",
        )
        if address in (RCC, RCC + 0x24, RCC + 0x34):
            value |= (value & 1) << 1
        elif address == ADC:
            value = self.regs.get(ADC, 0) & ~value
        elif address == ADC + 8:
            require(
                self.regs.get(RCC + 0x18, 0) & (1 << 9),
                "ADC clock disabled during conversion or initialization",
            )
            value &= ~(1 << 31)  # Idealized calibration completion.
            if value & 1:
                self.regs[ADC] = self.regs.get(ADC, 0) | 1
            if value & 4:
                require(
                    value & 1 and 0 <= self.sample <= 4095,
                    "Invalid ADC trigger or modeled input",
                )
                value &= ~4
                self.regs[ADC] = (
                    self.regs.get(ADC, 0) | 0xC | (0x10 if self.inject_overrun else 0)
                )
                self.regs[ADC + 0x40] = self.sample
        elif address == GPIOB + 0x18:
            require(self.regs.get(RCC + 0x14, 0) & (1 << 18), "GPIOB clock disabled")
            require(value in (1, 1 << 16), "Unexpected write to GPIOB BSRR")
            enabled = value == 1
            if self.now == 0 and not enabled:
                self.boot_output_clear = True
            if enabled != self.output:
                self.output = enabled
                self.transitions.append([self.now, enabled])
        elif address == IWDG and value == 0xAAAA:
            self.watchdog_feeds += 1
        self.regs[address] = value

    def tick(self, sample, *, main=True):
        self.now += 1
        self.sample = sample
        arm = self.arm
        if not self.cpu.reg_read(arm.UC_ARM_REG_PRIMASK):
            # Run the real vector handler. CPU context preservation stands in for exception entry/exit.
            context = self.cpu.context_save()
            self.cpu.reg_write(arm.UC_ARM_REG_LR, RETURN | 1)
            self.cpu.emu_start(self.systick, RETURN, count=128)
            require(
                self.cpu.reg_read(arm.UC_ARM_REG_PC) == RETURN,
                "SysTick handler did not return",
            )
            self.cpu.context_restore(context)
        if main:
            pc = self.cpu.reg_read(arm.UC_ARM_REG_PC)
            self.cpu.emu_start(pc | 1, RETURN, count=300)

    def drive(self, through_ms, sample, *, main=True):
        for _ in range(self.now, through_ms):
            self.tick(sample, main=main)

    def result(self, expected=None, *, faults=0):
        require(
            expected is None or self.transitions == expected,
            f"GPIO transitions mismatch: {self.transitions} != {expected}",
        )
        require(
            self.fault_count == faults,
            f"Unexpected Fault_Handler entries: {self.fault_count} != {faults}",
        )
        return {
            "elapsed_ms": self.now,
            "output_transitions_ms": self.transitions,
            "expected_transitions_checked": expected is not None,
            "adc_reads": self.adc_reads,
            "watchdog_feed_key_writes": self.watchdog_feeds,
            "fault_handler_entries": self.fault_count,
        }


def armed(linked):
    model = Stm32Model(linked)
    model.drive(500, LOW)
    model.drive(551, HIGH)
    require(model.output, "Fixture did not energize GPIO after a qualified event")
    return model


def run_scenarios(linked):
    results = {}
    model = Stm32Model(linked)
    model.drive(549, HIGH)  # High through startup never counts as a fresh edge.
    model.drive(550, LOW)
    model.drive(599, HIGH)
    model.drive(600, AMBIGUOUS)
    model.drive(619, HIGH)
    model.drive(620, LOW)
    model.drive(671, HIGH)
    model.drive(
        1600, HIGH
    )  # A continuously high input cannot retrigger after the hold.
    require(
        model.adc_reads == 1600 and model.watchdog_feeds == 1601,
        "Expected one conversion and feed per serviced millisecond",
    )
    results["startup_confirmation_hold_and_stuck_high"] = model.result(
        [[671, True], [1471, False]]
    )

    model = armed(linked)
    for end in (1000, 1550, 2100):
        model.drive(end - 1, HIGH)
        model.drive(end, LOW)
        model.drive(end + 51, HIGH)
    model.drive(2400, HIGH)
    results["retrigger_hard_cutoff"] = model.result([[551, True], [2351, False]])

    model = armed(linked)
    model.tick(INVALID)
    results["invalid_adc_input"] = model.result([[551, True], [552, False]])

    model = armed(linked)
    feeds = model.watchdog_feeds
    model.drive(561, HIGH, main=False)
    require(model.watchdog_feeds == feeds, "Watchdog fed despite a paused main loop")
    results["systick_lease_with_main_paused"] = model.result(
        [[551, True], [561, False]]
    )
    model.tick(HIGH)
    require(model.watchdog_feeds == feeds, "Watchdog fed despite a missed control tick")
    results["late_main_fault"] = model.result([[551, True], [561, False]], faults=1)

    model = armed(linked)
    feeds = model.watchdog_feeds
    model.inject_overrun = True
    model.tick(HIGH)
    require(model.watchdog_feeds == feeds, "Watchdog fed after injected ADC overrun")
    results["adc_overrun_fault"] = model.result([[551, True], [552, False]], faults=1)
    results["fresh_reset"] = Stm32Model(linked).result([])
    return results


def replay_samples(linked, path, expected):
    model = Stm32Model(linked)
    with path.open(newline="") as handle:
        rows = csv.DictReader(handle, delimiter="\t")
        require(
            rows.fieldnames is not None
            and {"time_ms", "adc_counts"} <= set(rows.fieldnames),
            "ADC TSV needs time_ms and adc_counts columns",
        )
        for index, row in enumerate(rows):
            time = int(row["time_ms"])
            require(
                time == index and time <= 100_000,
                "Expected a bounded 1 ms ADC trace starting at zero",
            )
            code = int(row["adc_counts"])
            require(0 <= code <= 4095, "ADC trace contains out-of-range data")
            if time:
                model.tick(code)
    require(model.now > 0, "ADC replay trace has no samples after reset")
    result = model.result(expected)
    result["adc_trace_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--elf", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--adc-samples", type=Path)
    parser.add_argument("--expected-high-ms", type=int)
    parser.add_argument("--expected-low-ms", type=int)
    args = parser.parse_args(argv)
    expected = None
    if args.expected_high_ms is not None or args.expected_low_ms is not None:
        if (
            args.adc_samples is None
            or args.expected_high_ms is None
            or args.expected_low_ms is None
        ):
            parser.error("Both expected transition times require --adc-samples")
        if not 0 < args.expected_high_ms < args.expected_low_ms:
            parser.error("Expected transitions require 0 < high time < low time")
        expected = [[args.expected_high_ms, True], [args.expected_low_ms, False]]
    sys.path.append(str(ROOT / ".tools/pir-unicorn"))
    try:
        import unicorn
    except ModuleNotFoundError as error:
        parser.exit(
            2,
            f"Unicorn unavailable ({error}). Install unicorn==2.1.4 in .tools/pir-unicorn.\n",
        )
    elf = args.elf.read_bytes()
    linked = flash_image(elf)
    cases = run_scenarios(linked)
    if args.adc_samples:
        cases["adc_trace_replay"] = replay_samples(linked, args.adc_samples, expected)
    report = {
        "status": "passed",
        "evidence_kind": "instruction_level_simulation",
        "physical_execution": "not tested",
        "cpu": "ARM Cortex-M0 (Thumb)",
        "engine": f"Unicorn {unicorn.__version__}",
        "elf_sha256": hashlib.sha256(elf).hexdigest(),
        "assumptions": [
            "The linked reset vector and target handlers execute as Cortex-M0 instructions.",
            "The model invokes the SysTick vector at 1 ms steps and preserves CPU context. NVIC exception timing is outside scope.",
            "ADC conversion readiness and RCC clocks are idealized. ADC counts can be replayed from an external model.",
            "PB0 writes represent digital logic only. Watchdog keys are observed. Watchdog oscillator, reset latency and load behavior require independent evidence.",
        ],
        "cases": cases,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(
        f"{len(cases)} Cortex-M0 instruction-level cases passed. ELF SHA-256 {report['elf_sha256']}"
    )


if __name__ == "__main__":
    main()
