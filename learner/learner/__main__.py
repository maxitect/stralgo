import logging
import os
from pathlib import Path

import uvicorn

from .app import create_app
from .machine import device_of
from .vectors import database_reader, database_stamp


def database_url() -> str:
    """`DATABASE_URL` from the environment, else that one line of the repository's `.env`: no other value is read."""
    if url := os.environ.get("DATABASE_URL"):
        return url
    env = Path(__file__).parents[2] / ".env"
    for line in env.read_text().splitlines() if env.is_file() else []:
        name, _, value = line.partition("=")
        if name.strip() == "DATABASE_URL":
            return value.strip().strip("\"'")
    raise SystemExit("DATABASE_URL is missing")


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
url = database_url()
uvicorn.run(
    create_app(database_reader(url), device=device_of(os.environ.get("LEARNER_DEVICE")), stamp=database_stamp(url)),
    host=os.environ.get("LEARNER_HOST", "127.0.0.1"),
    port=int(os.environ.get("LEARNER_PORT", "8000")),
    access_log=False,
)
