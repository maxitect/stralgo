---
id: T158
title: "The test of two households reads an export unpacked, and no longer fails by chance"
type: test
milestone: M7
epic: E11
depends_on: [T154]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §10.3", "SPEC §10.5"]
skills: []
---

# T158: The test of two households reads an export unpacked, and no longer fails by chance

## Context

`src/auth/two-households.test.ts` asks every route as one household and looks for anything of the other in the replies. `ask` reads each reply as text, the ZIP of `POST /api/leave/export` included, so its search runs over compressed bytes. That goes wrong in two ways:

- **It fails by chance.** `tellsRegion` looks for the other household's two-letter region code between word boundaries. In a check on 2 January 2027, 5% of 3,000 ZIPs of about 7 kB that did not hold the code matched all the same. A run of the whole suite failed that way once on that day; its reply was not kept, so chance is the likely cause and not a proven one.
- **It cannot see a leak.** Text of the other household inside the ZIP is compressed, so neither the search for its marks nor the one for its region would find it.

## Scope

**In**

- The test reads what is in the ZIP: the names of its files and their texts.
- One function that unpacks a ZIP in tests. `src/invited-household.test.ts` has it today.

**Out**

- The export itself, unless the test now shows a leak in it. Then say so in the report and mend it here if it is small.
- Any other check of the two tests, and a looser search.

## How it is built

1. Move `unzip` out of `src/invited-household.test.ts` into a helper for tests, beside the ones there are, and use it in both files.
2. In `ask`, a reply that is a ZIP becomes the names and texts of its files, joined, with the headers as before. Tell it by its content type.
3. The comparison of replies for ids of the other household and of nobody goes on working: a ZIP holds times, so check what that comparison does with the export.

## Acceptance criteria

- [ ] **AC1**: A leak inside the export is found.
  - _Verify (unit):_ with a mark of the other household put into one file of the export by hand, the test fails, and so it does with the other's region code. Neither change is kept.
- [ ] **AC2**: Chance no longer fails it.
  - _Verify (unit):_ no reply that reaches the search holds compressed bytes. Name every route whose reply is not text, and how `ask` reads it.
- [ ] **AC3**: Nothing else is looser.
  - _Verify (code):_ no expectation of the two files is removed or weakened, and `unzip` still checks the sums and sizes.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
