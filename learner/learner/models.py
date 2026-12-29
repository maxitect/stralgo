"""The models a request may name. Each is fitted on the rows and gives the candidates their probability of `liked`."""

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import torch
from sklearn.linear_model import LogisticRegression

RANDOM_STATE = 0
THREADS = 5
# Candidates are predicted in blocks of this size, so that memory does not grow with the pool
BATCH = 1024


@dataclass(frozen=True)
class Model:
    # The most features it takes, or None for any
    max_features: int | None
    max_rows: int | None
    # rows, liked, weights, candidates, device
    predict: Callable[[np.ndarray, np.ndarray, np.ndarray, np.ndarray, str], np.ndarray]


def stand_in(rows, liked, weights, candidates, device):
    model = LogisticRegression(random_state=RANDOM_STATE).fit(rows, liked, sample_weight=weights)
    return model.predict_proba(candidates)[:, 1]


def tabpfn_open(rows, liked, weights, candidates, device):
    """TabPFN version 2. Its checkpoint takes no weight for a row, so `weights` is not used."""
    from tabpfn import TabPFNClassifier
    from tabpfn.constants import ModelVersion

    torch.set_num_threads(THREADS)
    # The cache keeps the rows' part of the pass, which each block would otherwise compute again
    model = TabPFNClassifier.create_default_for_version(
        ModelVersion.V2, device=device, random_state=RANDOM_STATE, fit_mode="fit_with_cache"
    ).fit(rows, liked)
    blocks = [model.predict_proba(candidates[at : at + BATCH])[:, 1] for at in range(0, len(candidates), BATCH)]
    return np.concatenate(blocks)


MODELS = {
    "stand-in": Model(max_features=None, max_rows=None, predict=stand_in),
    "tabpfn-open": Model(max_features=500, max_rows=10_000, predict=tabpfn_open),
}
