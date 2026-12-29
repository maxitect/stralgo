import os

# A request holds a viewing history: no package may report anything, or open a sign-in page. Set before any import of
# them (SPEC §10.5)
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TABPFN_DISABLE_TELEMETRY"] = "1"
os.environ["TABPFN_NO_BROWSER"] = "1"
# The package refuses more than 1,000 rows on a CPU without it
os.environ["TABPFN_ALLOW_CPU_LARGE_DATASET"] = "true"
