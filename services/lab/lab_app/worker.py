"""Native execution worker for the standalone product queue and heartbeat."""

import argparse
import json
import os
import signal
import threading
import time
import uuid

from board_engineering.worker import work_one

from .settings import LabSettings
from .store import LabStore


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    settings = LabSettings.from_env()
    lab = LabStore(settings)
    stop = threading.Event()
    worker_id = "lab-" + uuid.uuid4().hex[:12]
    workers = settings.data / "workers"
    workers.mkdir(parents=True, exist_ok=True)
    heartbeat = workers / (worker_id + ".json")

    def beat():
        while not stop.is_set():
            temporary = heartbeat.with_suffix(".tmp")
            temporary.write_text(
                json.dumps(
                    {
                        "app": "ONYXUN Electronics Lab",
                        "worker_id": worker_id,
                        "pid": os.getpid(),
                        "heartbeat_epoch": time.time(),
                    }
                )
            )
            temporary.replace(heartbeat)
            stop.wait(1)

    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda _s, _f: stop.set())
    thread = threading.Thread(target=beat, daemon=True)
    thread.start()
    print(
        f"ONYXUN lab worker {worker_id}; queue {settings.engine.database}", flush=True
    )
    try:
        while not stop.is_set():
            processed = work_one(lab.engine, worker_id, stop)
            if args.once:
                break
            if not processed:
                stop.wait(settings.poll_seconds)
    finally:
        stop.set()
        thread.join(timeout=3)
        heartbeat.unlink(missing_ok=True)
        heartbeat.with_suffix(".tmp").unlink(missing_ok=True)


if __name__ == "__main__":
    main()
