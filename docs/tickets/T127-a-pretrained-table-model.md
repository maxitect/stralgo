---
id: T127
title: "A pretrained table model reads the same answers"
type: feat
milestone: M5
epic: E6
depends_on: [T126]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §4.6", "SPEC §6.3", "SPEC §9.2", "SPEC §10.1", "SPEC §10.2", "SPEC §10.5", "SPEC §10.6", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T127: A pretrained table model reads the same answers

## Context

TabPFN is a transformer trained once, by its authors, on synthetic tables. Given labelled rows and unlabelled ones, it predicts the labels of the second from the first in one pass. Nothing is fitted: a new answer is one more row the next day. It is made for a few hundred to a few thousand rows, which is what a viewer's answers are, and it can find what a linear model cannot. It needs Python, which this repository has not had.

This ticket builds it as a second learner behind the `learned` part of T126, far enough for T128 to measure it against the linear one. The daily job and the container on the host come after, in a ticket written only if T128 adopts it.

**Read `docs/research/learned-taste.md` first, all of it, then T126 and its code.** Section 7 of the research lists what was found about TabPFN and what was not. Do not revisit the choices of section 5: if one cannot be built as written, stop and report.

## Scope

**In**

- `learner/`: a Python service with one route that scores candidates from labelled rows.
- `src/sources/learner.ts`: its client, with Zod schemas.
- `src/backtest/learner-cache.ts`: a `RawLearner` (T126) that reads the service's answers from a cache, and what fills the cache.
- `scripts/test-learned.ts`: `--learner <name>` and `--cache <dir>`, so that every section T126 wrote, and those T128 will add, can run on this learner.
- `src/env.ts`: `LEARNER_URL`, optional.
- `package.json`: `learner`, `learner:test`, `learner:lint`. `.github/workflows/ci.yml` and `scripts/ci-changes.ts`: the service's checks where its files change.
- `.gitignore`: the model's weights and the Python caches.
- `docs/SPEC.md` §9.2 (the settings tried and their figures), §10.1, §10.2, §10.9, §11; `CLAUDE.md` (stack, commands, and the rule that the engine receives a learner's values as a map).

**Out**

- A daily job, a table of stored values, the service in `deploy/compose.yaml`, anything on the production host. The ticket for those is written if T128 adopts this learner.
- Any weight above 0 in `params.ts`: T128.
- Fine-tuning. Any other model than TabPFN and the stand-in of the tests.
- A call to the service from a request handler, from `rebuild`, or from anything under `src/engine/`.

## How it is built

### 1. Before any code

Read the current README and documentation of TabPFN (`github.com/PriorLabs/tabpfn`, `docs.priorlabs.ai`) and write into the report, with links:

1. Which versions exist, and for each: the limit on rows and features, and the licence of its weights, quoted.
2. Whether a weight per row can be given to `fit`.
3. How the weights are fetched, where they are kept, and whether fetching a version needs an account or a token.
4. What the package refuses on a CPU, and the setting that lifts it.

Then fix the versions:

- **`tabpfn-open`**: the newest version whose weights' licence allows a household to run it every day without asking. On 28 December 2026 that was version 2.
- **`tabpfn-latest`**: the newest version whose licence allows evaluation. It is measured only if its weights can be fetched with what the main checkout's `.env` holds. If they cannot, say so and go on with `tabpfn-open` alone. Nobody is asked for a token in this ticket.

Every figure names its version.

### 2. The service (`learner/`)

- Python pinned in `pyproject.toml` (`requires-python`), every dependency pinned, a committed `uv.lock`. PyTorch for CPU only. Suggested: FastAPI, uvicorn, pydantic, psycopg, numpy, scikit-learn, tabpfn; ruff and pytest for the checks.
- It gets `DATABASE_URL` and nothing else of the application's: no key, no token, no configuration of viewers. It never writes to the database.
- `GET /health` answers 200.
- `POST /score`:

```
{ "model": "tabpfn-open",
  "embeddingModel": "gemini-embedding-2",
  "dimensions": 64,
  "rows": [{ "titleId": "tt…", "liked": true, "weight": 1.2 }, …],
  "candidates": ["tt…", …] }
→ { "values": [{ "titleId": "tt…", "value": 0.83 }, …] }
```

  - `value` is the model's probability of `liked`, one for each candidate, in the order asked.
  - 400, with a sentence saying why, for: an unknown `model`; a title with no vector of `embeddingModel`; a title twice among the rows or twice among the candidates; a title that is both a row and a candidate; no liked row or no other row; a weight that is not a finite number above 0; `dimensions` that the model cannot take.
- **Vectors.** Read from `title_embeddings` where `model_id` is `embeddingModel`, once, and kept in memory (about 80 MB for the catalogue). Vectors of another model are never read beside them (SPEC §4.6). Each is scaled to unit length.
- **Features.** `dimensions` of 0 gives the model the unit vector as it is. Above 0, the principal components of the catalogue's vectors, fitted once per value on every vector read, with no label, by a full decomposition (no randomised solver), and kept in memory. A hidden title's vector is part of that fit: it is the title's text, not anyone's history.
- **The model.** One classifier per request: fit on the rows, probabilities for the candidates in batches of a fixed size, so that memory does not grow with the pool. A fixed `random_state`, a fixed number of threads, and the device `cpu` unless `LEARNER_DEVICE` says otherwise. If a viewer has more rows than the package allows on a CPU, lift the limit by its own setting and report the time.
- **Weights per row.** If the model takes them, give them. If not, ignore them, say so in SPEC §9.2 and in the report, and keep the field in the request.
- **The stand-in.** `model: "stand-in"` is scikit-learn's logistic regression on the same features. It exists for the tests and to check the wiring: no test fetches a weight file or opens a connection outside the machine.
- **Where the weights go.** A directory outside the repository or one that `.gitignore` names, set through the package's own variable. Never in the image's committed layers as a file of this repository, never in a commit.
- `learner/Dockerfile` builds the service. It is not added to any compose file here.

### 3. The client (`src/sources/learner.ts`)

Zod schemas for the request and the reply, and one function that posts and returns the parsed reply, as every client in `src/sources/` does. Nothing outside it sees an unparsed reply. A reply that lacks a candidate, or holds a value that is not a finite number, is an error.

### 4. The cache (`src/backtest/learner-cache.ts`)

The backtest is synchronous and a call to the service is not. So a section runs twice:

1. **Record.** A `RawLearner` that keeps each request it is given (model, dimensions, embedding model, the rows as title, side and weight, the candidates) and answers 0 for every candidate. What the section prints on this pass is thrown away.
2. **Fetch.** Each recorded request whose key has no file in the cache is posted, one at a time, and its reply written to `<cache>/<key>.json`. The key is the SHA-256 of the request with its rows and candidates sorted by title. A request that failed writes nothing.
3. **Read.** A `RawLearner` that looks each request up by its key and throws, naming `--cache`, on a miss.

- Passed through `learnedWith` of T126, this gives a `LearnedOf`: the rule of T126 that a title never teaches its own score, the least number of answers and the percentile rank all apply unchanged. Do not copy them.
- `--cache` is required with `--learner` and names a directory under the main checkout's `.private/`, by absolute path. The cache holds what the viewers watched and answered: it is never committed and never quoted.
- The same request is never paid for twice. A changed row, weight, candidate or setting is another key.
- Print how many requests were read from the cache and how many fetched.

### 5. The settings

Written into SPEC §9.2 before any figure. No other value is tried.

- `tabpfn-open`: `dimensions` of 64 and of 128.
- `tabpfn-latest`, if it is measured: `dimensions` of 0 if its limits allow 768 features, otherwise 128.
- For each, `--section part` of `scripts/test-learned.ts` with the sealed list of T126 (`.private/labels/sealed-learned.csv`, the same file, made again by T126's command only if the ticket's database is newer). The figure and the rule are those of T126 §7: liked over disliked of `learned alone`, all pairs, summed over the viewers with a model; within 0.005 the smaller `dimensions` stands.
- One setting per version goes on to T128.

**Never give the part a weight on the real pool by any other command than that script with `--sealed-ids`** (T126 §6).

## Notes

- Start the service against the ticket's own database. It must be the copy the script reads, or the vectors differ.
- The machine that runs this ticket is not the production host. Times are reported with the number of cores and the memory of the machine, on `cpu`. The committed compose file gives `app` and `scheduler` 768 MB each (SPEC §10.6): the peak this service needs is what T128 and the next ticket must know.
- Tests in Python use invented titles and vectors of 8 dimensions, held in memory behind the same interface the database reader has. Viewers, where a test names any, are Alex and Sam.
- Requests and replies are not logged in full: a line with the model, the counts and the time is enough.
- If one call over the whole pool takes more than 10 minutes, do not go on to the settings: report the time and stop. T128 cannot run on that.

## Acceptance criteria

- [ ] **AC1**: The facts of step 1 are in the report, with links, and the two versions are fixed.
  - _Verify (code):_ the report's section, and SPEC §10.9 naming the model, each version used and the licence of its weights.
- [ ] **AC2**: The service answers a value for every candidate, in order.
  - _Verify (api):_ `curl` with the stand-in and invented titles returns 200 and one value per candidate; `pytest` covers the same.
- [ ] **AC3**: It refuses what it cannot answer.
  - _Verify (api):_ each of the seven cases of step 2 returns 400 with its sentence, and a valid request still returns 200.
- [ ] **AC4**: Nothing leaks.
  - _Verify (unit):_ no request recorded for a split holds a hidden title or a held out answer among its rows, and none holds a title as a row and a candidate.
- [ ] **AC5**: The cache pays once.
  - _Verify (unit):_ against a stand-in server, a second run fetches nothing; a changed weight fetches one request; a miss on the reading pass throws.
- [ ] **AC6**: Equal inputs give equal orders.
  - _Verify (cli):_ two calls with the same request for one viewer over the real pool, the cache emptied between them: the largest difference of a value, and whether the first 100 candidates stand in the same order. Reported for each version.
- [ ] **AC7**: Its cost is known.
  - _Verify (cli):_ for each version and each viewer over the whole pool on `cpu`: the time of a call, the memory at its peak, and the sizes of the image and of the weights. Reported whatever they are.
- [ ] **AC8**: It orders answers it has not seen.
  - _Verify (backtest):_ the table of every setting of step 5 per viewer in SPEC §9.2, beside `taste alone` and the linear model of T126, with the setting that goes on.
- [ ] **AC9**: Nothing needs the service.
  - _Verify (cli):_ with the service stopped and `LEARNER_URL` unset, `pnpm backtest --anonymise` prints the report it printed before this ticket and `pnpm job rebuild` succeeds.
- [ ] **AC10**: No weight file and no cached answer is in the repository.
  - _Verify (code):_ `git status --ignored` and `git log --stat` of the branch show neither.
- [ ] **AC11**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2); `pnpm learner:lint` and `pnpm learner:test` pass, here and in CI.
