"""`POST /score`: a probability of `liked` for each candidate, from the labelled rows."""

import logging
import math
import resource
import sys
import threading
import time

import numpy as np
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictBool, StrictFloat, StrictInt

from .models import MODELS
from .vectors import Catalogue, Reader

log = logging.getLogger("learner")


class Row(BaseModel):
    model_config = ConfigDict(extra="forbid")

    titleId: str
    liked: StrictBool
    weight: StrictFloat | StrictInt


class Score(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model: str
    embeddingModel: str
    dimensions: StrictInt
    rows: list[Row]
    candidates: list[str]


class Refusal(Exception):
    pass


def peak_memory() -> float:
    """In GB. Linux counts in kilobytes and macOS in bytes."""
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak * (1 if sys.platform == "darwin" else 1024) / 1e9


def check(request: Score) -> None:
    """Everything that can be refused without reading a vector."""
    if request.model not in MODELS:
        raise Refusal(f"unknown model {request.model!r}: one of {', '.join(MODELS)}")
    rows = [row.titleId for row in request.rows]
    for name, titles in (("rows", rows), ("candidates", request.candidates)):
        if len(set(titles)) != len(titles):
            raise Refusal(f"a title stands twice among the {name}")
    if set(rows) & set(request.candidates):
        raise Refusal("a title is both a row and a candidate")
    if len({row.liked for row in request.rows}) < 2:
        raise Refusal("the rows need at least one liked row and at least one other")
    if not all(math.isfinite(row.weight) and row.weight > 0 for row in request.rows):
        raise Refusal("every weight must be a finite number above 0")
    most = MODELS[request.model].max_rows
    if most is not None and len(rows) > most:
        raise Refusal(f"{request.model} takes at most {most} rows")


def check_dimensions(request: Score, catalogue: Catalogue) -> None:
    features = catalogue.unit.shape[1] if request.dimensions == 0 else request.dimensions
    most = MODELS[request.model].max_features
    if request.dimensions < 0 or request.dimensions > catalogue.size:
        raise Refusal(f"dimensions must be from 0 to {catalogue.size}")
    if most is not None and features > most:
        raise Refusal(f"{request.model} takes at most {most} features, and dimensions {request.dimensions} has more")


def create_app(read: Reader, device: str = "cpu") -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    catalogues: dict[str, Catalogue] = {}
    # One model at a time: two would share the threads and add up their memory
    lock = threading.Lock()

    @app.exception_handler(Refusal)
    def refused(_: Request, refusal: Refusal):
        return JSONResponse({"error": str(refusal)}, status_code=400)

    @app.exception_handler(RequestValidationError)
    def malformed(_: Request, error: RequestValidationError):
        # The field and the fault, never the value: a request holds a viewing history
        first = error.errors()[0]
        return JSONResponse({"error": f"{'.'.join(map(str, first['loc']))}: {first['msg']}"}, status_code=400)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.post("/score")
    def score(request: Score):
        start = time.monotonic()
        check(request)
        with lock:
            catalogue = catalogues.get(request.embeddingModel)
            if catalogue is None:
                catalogue = Catalogue(*read(request.embeddingModel))
                # A name with no vector is not kept, so that one embedded later is still read
                if catalogue.at:
                    catalogues[request.embeddingModel] = catalogue
            rows = sorted(request.rows, key=lambda row: row.titleId)
            missing = [t for t in [row.titleId for row in rows] + request.candidates if t not in catalogue.at]
            if missing:
                count, first = len(missing), missing[0]
                raise Refusal(f"no vector of {request.embeddingModel} for {count} of the titles, as {first!r}")
            check_dimensions(request, catalogue)
            values = []
            if request.candidates:
                features = catalogue.features(request.dimensions)
                values = MODELS[request.model].predict(
                    features[[catalogue.at[row.titleId] for row in rows]],
                    np.array([row.liked for row in rows], dtype=int),
                    np.array([row.weight for row in rows], dtype=float),
                    features[[catalogue.at[title] for title in request.candidates]],
                    device,
                )
        log.info(
            "%s, dimensions %d: %d rows, %d candidates, %.1f s, peak %.2f GB",
            request.model,
            request.dimensions,
            len(rows),
            len(request.candidates),
            time.monotonic() - start,
            peak_memory(),
        )
        return {"values": [{"titleId": t, "value": float(v)} for t, v in zip(request.candidates, values, strict=True)]}

    return app
