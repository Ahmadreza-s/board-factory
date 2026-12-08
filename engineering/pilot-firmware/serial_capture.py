"""POSIX 3.3 V TTL UART bench capture; records observations without assigning physical passes."""

import argparse
import hashlib
import json
import os
import re
import select
import termios
import time
from datetime import UTC, datetime
from pathlib import Path


def matches_reply(command, line):
    tokens = command.split()
    if line == "ERR CMD":
        return True
    if tokens[0] == "PING":
        return line == "OK BF3"
    if tokens[0] == "STAT":
        return re.fullmatch(r"S [0-9A-F]{2}(?: [0-9A-F]{8}){3} [01]", line) is not None
    if tokens[0] == "GET" and len(tokens) == 2:
        return (
            line == "ERR SAMPLE"
            or re.fullmatch(r"V" + re.escape(tokens[1]) + r" [0-9]+ [0-9]+ [NC]", line)
            is not None
        )
    if tokens[0] in ("CLEAR", "CAL"):
        return line == "OK " + tokens[0]
    if tokens[0] == "OUT" and len(tokens) == 2:
        return line == "ERR UNSAFE" or line == "OK OUT " + tokens[1]
    if tokens[0] == "I2C":
        return re.fullmatch(r"ERR I2C [1-4]|I(?: [0-9A-F]{2}){1,8}", line) is not None
    return False


def capture(
    port,
    baud,
    seconds,
    output,
    commands,
    *,
    allow_output=False,
    allow_i2c=False,
    identity=None,
):
    if baud not in (9600, 115200) or not 0 < seconds <= 3600:
        raise ValueError("Unsupported baud or capture duration")
    normalized = []
    for command in commands:
        if not re.fullmatch(r"[A-Z0-9a-f ]{1,63}", command):
            raise ValueError("Commands must be bounded single ASCII lines")
        command = " ".join(command.split())
        if not command:
            raise ValueError("Empty serial command")
        if command.startswith("OUT ") and command != "OUT 0" and not allow_output:
            raise ValueError("Use --allow-output for an explicit bench output lease")
        if command.startswith("I2C ") and not allow_i2c:
            raise ValueError("Review the sensor register, then use --allow-i2c")
        normalized.append(command)
    commands = normalized
    output.mkdir(parents=True, exist_ok=False)
    fd = os.open(port, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
    original = termios.tcgetattr(fd)
    settings = termios.tcgetattr(fd)
    settings[:4] = [0, 0, termios.CS8 | termios.CREAD | termios.CLOCAL, 0]
    settings[4] = settings[5] = getattr(termios, "B" + str(baud))
    settings[6][termios.VMIN] = 0
    settings[6][termios.VTIME] = 0
    started = time.monotonic()
    frames, transcript, responses, diagnostics, buffer = [], [], [], [], bytearray()
    raw = bytearray()

    def receive(until, command=None):
        while time.monotonic() < until:
            while b"\n" in buffer:
                end = buffer.index(b"\n") + 1
                line = bytes(buffer[:end])
                del buffer[:end]
                value = line.decode("ascii", errors="backslashreplace").rstrip("\r\n")
                item = {"elapsed_s": time.monotonic() - started, "line": value}
                transcript.append(item)
                match = re.fullmatch(r"A([01]) ([0-9A-F]{4})", value)
                if match:
                    frames.append(
                        {**item, "channel": int(match[1]), "raw": int(match[2], 16)}
                    )
                else:
                    if command is not None and matches_reply(command, value):
                        responses.append({**item, "command": command})
                        return True
                    diagnostics.append(item)
            ready, _, _ = select.select(
                [fd], [], [], min(0.05, max(0, until - time.monotonic()))
            )
            if not ready:
                continue
            data = os.read(fd, 4096)
            raw.extend(data)
            buffer.extend(data)
            if len(buffer) > 65536:
                raise ValueError("Unframed serial input exceeds capture limit")

    try:
        termios.tcsetattr(fd, termios.TCSANOW, settings)
        for command in commands:
            os.write(fd, (command + "\n").encode("ascii"))
            deadline = time.monotonic() + 2.0
            if not receive(deadline, command):
                raise TimeoutError("No response to " + command)
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            receive(end)
    finally:
        if allow_output:
            try:
                os.write(fd, b"OUT 0\n")
            except OSError:
                pass
        termios.tcsetattr(fd, termios.TCSANOW, original)
        os.close(fd)
        (output / "uart.raw").write_bytes(raw)
        (output / "transcript.json").write_text(json.dumps(transcript, indent=2) + "\n")
    summary = {
        "recorded_at": datetime.now(UTC).isoformat(),
        "port": port,
        "baud": baud,
        "capture_seconds": seconds,
        "raw_sha256": hashlib.sha256(raw).hexdigest(),
        "responses": responses,
        "diagnostics": diagnostics,
        "frames": len(frames),
        "channels": {},
        "physical_test_status": "observations_only",
        "engineering_approved": False,
        "identity": identity,
    }
    for ch in (0, 1):
        selected = [f for f in frames if f["channel"] == ch]
        if selected:
            interval = selected[-1]["elapsed_s"] - selected[0]["elapsed_s"]
            summary["channels"][str(ch)] = {
                "frames": len(selected),
                "minimum_raw": min(f["raw"] for f in selected),
                "maximum_raw": max(f["raw"] for f in selected),
                "observed_hz": (len(selected) - 1) / interval if interval > 0 else None,
            }
    (output / "capture.json").write_text(json.dumps(summary, indent=2) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True)
    parser.add_argument("--baud", type=int, choices=[9600, 115200], required=True)
    parser.add_argument("--seconds", type=float, default=60)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--command", action="append")
    parser.add_argument("--allow-output", action="store_true")
    parser.add_argument("--allow-i2c", action="store_true")
    parser.add_argument(
        "--board-kind", choices=["development_board", "custom_pcb"], required=True
    )
    parser.add_argument("--unit-serial", required=True)
    parser.add_argument("--contract", type=Path, required=True)
    parser.add_argument("--firmware", type=Path, required=True)
    args = parser.parse_args()
    contract = json.loads(args.contract.read_text())
    identity = {
        "board_kind": args.board_kind,
        "unit_serial": args.unit_serial,
        "design_revision": contract["design_revision"],
        "firmware_sha256": hashlib.sha256(args.firmware.read_bytes()).hexdigest(),
    }
    print(
        json.dumps(
            capture(
                args.port,
                args.baud,
                args.seconds,
                args.output,
                args.command or ["PING", "STAT", "GET 0"],
                allow_output=args.allow_output,
                allow_i2c=args.allow_i2c,
                identity=identity,
            ),
            indent=2,
        )
    )
