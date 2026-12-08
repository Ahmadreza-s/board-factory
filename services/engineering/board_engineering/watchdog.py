"""Stop a stage process group on timeout, cancellation or loss of the worker pipe."""

import os
import resource
import select
import signal
import subprocess
import sys
import time


def main():
    timeout, *command = sys.argv[1:]
    stopping = False

    def stop(_signum, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (512 * 1024 * 1024, 512 * 1024 * 1024))
    process = subprocess.Popen(
        command, stdin=subprocess.DEVNULL, start_new_session=True
    )
    started = time.monotonic()
    code = 1
    try:
        while process.poll() is None:
            ready, _, _ = select.select([sys.stdin], [], [], 0.1)
            if ready and not os.read(sys.stdin.fileno(), 1024):
                print("Worker control pipe closed; terminating stage", flush=True)
                break
            if stopping:
                print("Stage cancellation requested", flush=True)
                break
            if time.monotonic() - started > float(timeout):
                print("Stage deadline exceeded", flush=True)
                code = 124
                break
        else:
            code = process.returncode
    finally:
        # Always clean remaining descendants, including after a successful parent.
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            pass
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()
    raise SystemExit(code)


if __name__ == "__main__":
    main()
