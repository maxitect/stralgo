"""Fetches the weights of TabPFN once, by a fit on a few made-up rows. The service itself has no route out."""

import numpy as np

from .models import MODELS

random = np.random.default_rng(0)
rows = random.standard_normal((8, 4)).astype(np.float32)
MODELS["tabpfn-open"].fit(rows, np.arange(8) % 2, np.ones(8), "cpu")(rows)
print("learner: the weights are there")
