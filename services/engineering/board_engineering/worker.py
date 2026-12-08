"""Run independently of Uvicorn/HTTP. Several local workers may share the queue."""

import argparse
import signal
import threading
import uuid

from .config import Settings, write_json
from .store import LeaseLost, Store
from .workflow import Cancelled, Execution, WorkerStopping


def work_one(store, worker_id, stop, executor=Execution):
    job = store.claim(worker_id)
    if not job:
        return False
    execution = executor(store, job, stop)
    try:
        result = execution.run()
        store.finish(job, "succeeded", result=result, files=execution.files())
    except LeaseLost:
        # The new owner alone may publish. Unindexed files stay quarantined.
        pass
    except WorkerStopping:
        try:
            store.relinquish(job)
        except LeaseLost:
            pass
    except Exception as error:  # noqa: BLE001 -- A failed job must not terminate the queue worker.
        status = "cancelled" if isinstance(error, Cancelled) else "failed"
        write_json(
            execution.out / "failure.json",
            {
                "input_hash": job["input_hash"],
                "attempt_id": job["attempt_id"],
                "status": status,
                "error": str(error),
            },
        )
        try:
            store.finish(job, status, error=str(error)[-4000:], files=execution.files())
        except LeaseLost:
            pass
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--once", action="store_true", help="Process at most one accepted job"
    )
    args = parser.parse_args()
    settings = Settings.from_env()
    store = Store(settings)
    stop = threading.Event()
    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda _s, _f: stop.set())
    worker_id = "local-" + uuid.uuid4().hex[:12]
    print(f"Engineering worker {worker_id}; queue {settings.database}", flush=True)
    while not stop.is_set():
        processed = work_one(store, worker_id, stop)
        if args.once:
            break
        if not processed:
            stop.wait(settings.poll_seconds)


if __name__ == "__main__":
    main()
