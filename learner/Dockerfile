# The learner service (SPEC §10.1). No compose file holds it. Build: docker build -t stralgo-learner learner
# It takes DATABASE_URL, and keeps the model's weights, fetched on first use, in /weights
FROM ghcr.io/astral-sh/uv:0.13.6-python3.13-trixie-slim AS build
WORKDIR /app
COPY pyproject.toml uv.lock ./
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
RUN uv sync --locked --no-dev --no-cache

FROM python:3.13-slim-trixie
# LightGBM, which tabpfn depends on, needs OpenMP
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/.venv .venv
COPY learner learner
RUN useradd --system learner && mkdir /weights && chown learner /weights
USER learner
ENV PATH=/app/.venv/bin:$PATH TABPFN_MODEL_CACHE_DIR=/weights LEARNER_HOST=0.0.0.0 LEARNER_PORT=8000
EXPOSE 8000
CMD ["python", "-m", "learner"]
