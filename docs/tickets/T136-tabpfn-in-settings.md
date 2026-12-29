---
id: T136
title: "TabPFN beside the linear model in Settings, where a server has the room"
type: feat
milestone: M5
epic: E6
depends_on: [T127, T135]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §9.2", "SPEC §9.7", "SPEC §10.1", "SPEC §10.5", "SPEC §10.6", "SPEC §10.9", "SPEC §11"]
skills: [zod4]
---

# T136: TabPFN beside the linear model in Settings, where a server has the room

## Context

T135 lets the admin test the linear model in the app and ask about its picks. TabPFN (T127) stands there as "not available on this server", because it needs its Python service. This ticket makes the service an optional part of an instance, so that TabPFN can be tested and asked about in the same way.

**What it costs.** At 64 `dimensions`, on a laptop's CPU with 5 threads, one call over the pool takes 444 s for a viewer with 815 answers and 265 s for one with 302, with 5.3 GB of memory at the peak. The open answers took 41 minutes in eight calls. The windows of next watches have never been run: at least one call for each viewer and window, about 17, so perhaps an hour and a half more (an estimate). A small server may be much slower, or lack the memory.

**What is known of it.** Alone it orders answers no better than the linear model (1.3780 against 1.3812). Its next watches were never measured, and that is what decided against the linear model. It ordered series better than the engine by 0.10 for each viewer: a lead that nobody set out to test.

**Read the reports of T127 and T135, and SPEC §9.2, §10.1 and §10.9 first.**

## Scope

**In**

- The service as an optional part of `deploy/compose.yaml`, off by default, and how to switch it on in `deploy/README.md`.
- TabPFN's switch and its button in _Experimental_, and a version `tabpfn` for the blind verdicts.
- A check of the machine, which decides whether TabPFN can be switched on, and a GPU where there is one.
- The job `learner-test` (T135) for TabPFN, in parts that survive a stop.
- `docs/SPEC.md`: §8.3, §9.2, §9.7, §10.1, §10.5, §10.6, §10.9, §11.

**Out**

- Serving TabPFN: as T135.
- Any setting but `tabpfn-open` with 64 `dimensions`. Fewer estimators. A later version, whose licences leave out this use (§10.9).
- GPUs of other makers than NVIDIA. Apple's cannot be reached from a container.
- Switching the service on at the production host: the maintainer decides that, after a look at its free memory.

## How it is built

1. **The service** gets a compose profile, `learner`. Without the profile nothing of it is built, pulled or started, and `deploy/update.sh` works as before. It has a limit on memory and on processors, so that it cannot starve the app and the database; no port on the host; a user of the database that can only read the vectors; and no other secret. The weights are fetched once into a volume.
2. **The check of the machine.** The service looks at what it runs on and answers it on a route of its own, `GET /machine`: the device it would use, the processors and the memory that its container may use (the limits of the container, not those of the host), the GPU with its free memory, and the time of a short trial on made-up rows of the real size (815 rows, 64 `dimensions`, one block of 1,024 candidates). No real title or answer is in the trial. From it comes one of three answers:

   | | When | What the page does |
   |---|---|---|
   | **Can run** | memory enough, and the trial says that a call over the pool takes at most `learner_call_max_minutes = 25` (15 until the maintainer raised it on 29 December 2026) | the switch and _Test it_ can be used; it says "on the processor" or "on the graphics card", and how long a test takes |
   | **Too slow** | memory enough, but longer than that | both are off, with the time worked out and the limit |
   | **Too little memory** | under `learner_min_memory_gb = 7` for a processor | both are off, with what there is and what is needed. The model is not loaded and no trial is run |

   - **Speed is measured, not guessed from the number of cores**: two processors with as many cores differ too much. The memory is a rule, since running out of it is what does harm.
   - The least memory of a GPU is not known. Measure it, and put it in the spec and in a parameter of its own.
   - The check runs when the service first answers, when its machine or version changed, and when the admin presses _Check again_. Its result is stored with the time.
   - The handler and the job both refuse a test or a switch that the last check does not allow. A machine that no longer passes switches the asking off and says why.
3. **A GPU** is used where the container is given one that passes. `learner/` has PyTorch for the processor alone today: the GPU needs an image of its own, chosen by a second profile, `learner-gpu`, so that nobody without one downloads it. Its values differ a little from a processor's, so the device is part of the key of a kept reply, is stored with each test, and no test mixes two.
4. **`LEARNER_URL`** names the service to the scheduler, which asks for its health and its check and notes both, since a request handler calls no other service. Without a service the page says that this server does not run it, and names the section of `deploy/README.md`.
5. **The test** uses the protocol and the tables of T135, with `tabpfn` as the learner. Each reply of the service is kept until the test ends (`src/backtest/learner-cache.ts` has the key), so that a test that gave way to the daily chain, was stopped by a restart, or lost the service goes on where it was. The replies hold what a viewer is likely to want: they are kept inside the instance's own volume and deleted when the test ends.
6. **The time** is worked out from the check, and again from the first real call, and shown: "about 2 hours left". If the whole test would take more than `learner_test_max_hours = 12` by the first real call, it stops there and says so.
7. **Asking about its picks** needs one call for each viewer, once a week, in the job `experiments`. A failure is recorded and does not fail the chain of Sunday.
8. **"Built with PriorLabs-TabPFN"** stands on _About_ where the service is available: the licence asks for it (§10.9).

## Notes

- Tests use the stand-in of the service. No test fetches weights.
- A call at 64 `dimensions` took 444 s on the laptop, so it passes the limit of 25 minutes, which allows a processor about a third as fast. In a container on the same laptop it takes about 19 minutes, which the maintainer accepts for a machine without a graphics card. The time grows with the answers.
- The figures to meet on a copy made as the report of T126 says: TabPFN alone gives 0.721 and 0.657. The replies for them are in `.private/learned-cache/` on the maintainer's machine, so that they need not be worked out again.
- The weights, the image and the cache of T127 are on the maintainer's machine. Do not remove them.
- Do not run its next watches on real answers while building: the first test in the app does that, by the protocol.

## After the deploy

1. Look at the free memory of the production host (see the server docs) before the profile is switched on: the check sees what the container may use, and not what the other programs of the host need.
2. Switch the profile on and read what the check says on the page. If it can run, press _Test it_ in the evening. If it cannot, switch the profile off again.

## Acceptance criteria

- [ ] **AC1**: An instance without the profile is as before.
  - _Verify (cli):_ `docker compose config` without the profile names no learner; the app starts, and the page says that TabPFN is not available and why.
- [ ] **AC2**: With the profile, TabPFN can be tested from the page.
  - _Verify (browser, api):_ with the stand-in: available, _Test it_, progress with the time left, the result, _Stop_.
- [ ] **AC3**: A test goes on where it was.
  - _Verify (unit):_ stopped by the chain, by a restart and by a service that went away: no reply is asked for twice, and the figures equal those of a test in one go.
- [ ] **AC4**: Only a machine that is good enough can switch it on.
  - _Verify (unit, api):_ with made-up answers of `/machine`: enough on a processor, enough on a GPU, too slow, too little memory. Each shows its sentence; in the last two the switch and _Test it_ are off, and their routes and `pnpm job learner-test tabpfn` refuse too.
  - _Verify (cli):_ a container limited to 4 GB says that it has too little and does not load the model; one limited to a single processor gives a longer time than one with five.
  - _Verify (unit):_ a test whose first real call shows more than `learner_test_max_hours` stops, stores no figure, and says why.
- [ ] **AC5**: The service can harm nothing.
  - _Verify (cli):_ its user of the database cannot write and cannot read an account, a session or a key; it has no port on the host; at its limit of memory it dies alone, and the app and the database go on.
- [ ] **AC6**: Its figures are those of the laptop.
  - _Verify (db):_ from the kept replies, 0.721 and 0.657 for the learned part alone.
- [ ] **AC7**: Its replies do not stay.
  - _Verify (cli):_ after a test that ended and one that was stopped for good, the volume holds none; no log holds a title.
- [ ] **AC8**: Its picks are asked about as the linear model's are, and nothing served changes.
  - _Verify (api, db):_ T135's AC1 and AC2 for `tabpfn`; a service that is down fails neither `experiments` nor the chain.
- [ ] **AC9**: A GPU is used where there is one, and mixed with nothing.
  - _Verify (unit):_ a reply worked out on another device is not taken from the kept ones, and a test says which device it ran on.
  - _Verify (host):_ on a machine with an NVIDIA GPU: the check, the time of a call, the memory it takes, and the figures beside those of a processor. Handed back if there is no such machine; the page then calls the GPU untried.
- [ ] **AC10**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2); `pnpm learner:lint` and `pnpm learner:test` pass, here and in CI with `full-ci`.
