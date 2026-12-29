"""What the service runs on: the limits of its container, not those of the host, and a trial on made-up rows."""

import hashlib
import logging
import os
import time
from importlib.metadata import version as package_version
from pathlib import Path

import numpy as np
import torch

from .models import MODELS

log = logging.getLogger("learner")

CGROUP = Path("/sys/fs/cgroup")
# The real size of a call over the pool: a viewer's rows, the settings' features and one block of candidates
TRIAL_ROWS, TRIAL_FEATURES, TRIAL_CANDIDATES = 815, 64, 1024
PACKAGES = ("numpy", "scikit-learn", "tabpfn", "torch")


def read_first(*paths: Path) -> list[str] | None:
    for path in paths:
        try:
            return path.read_text().split()
        except OSError:
            continue
    return None


def processors(root: Path = CGROUP) -> float:
    """The processors the process may use: its affinity, or the share of its control group where that is less."""
    count = float(len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1)
    if (two := read_first(root / "cpu.max")) and two[0] != "max":
        return min(count, int(two[0]) / int(two[1]))
    quota = read_first(root / "cpu" / "cpu.cfs_quota_us")
    period = read_first(root / "cpu" / "cpu.cfs_period_us")
    if quota and period and int(quota[0]) > 0:
        return min(count, int(quota[0]) / int(period[0]))
    return count


def memory_bytes(root: Path = CGROUP) -> int:
    """The memory the process may use: its control group's limit, or all there is where that is less."""
    all_there_is = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    limit = read_first(root / "memory.max", root / "memory" / "memory.limit_in_bytes")
    return all_there_is if not limit or limit[0] == "max" else min(all_there_is, int(limit[0]))


def device_of(wanted: str | None) -> str:
    return wanted or ("cuda" if torch.cuda.is_available() else "cpu")


def code_version() -> str:
    """Stands for what changes a value and is not in a request: the service's code and its packages."""
    found = hashlib.sha256()
    for file in sorted(Path(__file__).parent.glob("*.py")):
        found.update(file.read_bytes())
    for name in PACKAGES:
        found.update(f"{name}=={package_version(name)}".encode())
    return found.hexdigest()


def gpu() -> dict | None:
    if not torch.cuda.is_available():
        return None
    free, _ = torch.cuda.mem_get_info()
    return {"name": torch.cuda.get_device_name(), "free_bytes": free}


def trial(model: str, device: str) -> dict:
    """The times of one fit and of one block of candidates. No real title or answer is in it."""
    random = np.random.default_rng(0)
    rows = random.standard_normal((TRIAL_ROWS, TRIAL_FEATURES)).astype(np.float32)
    liked = np.arange(TRIAL_ROWS) % 2
    candidates = random.standard_normal((TRIAL_CANDIDATES, TRIAL_FEATURES)).astype(np.float32)
    start = time.monotonic()
    predict = MODELS[model].fit(rows, liked, np.ones(TRIAL_ROWS), device)
    fitted = time.monotonic()
    predict(candidates)
    return {"fit_seconds": fitted - start, "block_seconds": time.monotonic() - fitted}


def check(model: str, device: str, min_memory_bytes: int) -> dict:
    """The answer of `GET /machine`. With too little memory for a processor the model is not loaded."""
    found = {
        "version": code_version(),
        "device": device,
        "processors": processors(),
        "memory_bytes": memory_bytes(),
        "gpu": gpu() if device == "cuda" else None,
        "trial": None,
        "error": None,
    }
    if device == "cpu" and found["memory_bytes"] < min_memory_bytes:
        return found
    try:
        found["trial"] = trial(model, device)
    except torch.cuda.OutOfMemoryError:
        found["error"] = "out of memory"
    except Exception as error:
        log.exception("the trial failed")
        found["error"] = type(error).__name__
    return found
