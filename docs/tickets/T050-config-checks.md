---
id: T050
title: "A wrong time zone or language is reported at start-up"
type: fix
milestone: M5
epic: E9
depends_on: [T032]
serial: []
migrations: false
own_db: false
requires_human: false
spec: ["SPEC §10.8"]
skills: []
---

# T050: A wrong time zone or language is reported at start-up

## Context

`src/config.ts` accepts two values that fail later. A `language` such as `en_GB` stops the application with an error that does not name the setting. A `timezone` that Node knows and PostgreSQL does not, such as `US/Pacific`, passes, and the Stats page (T038) then answers 500.

## Scope

**In**

- `language`: the configuration schema accepts only a well-formed language tag, and names the field when it is not.
- `timezone`: `serve` and the scheduler check at start-up that PostgreSQL lists the zone in `pg_timezone_names`, and stop with a message that names the field and the value.
- `docs/SPEC.md` §10.8.

**Out**

- Any other setting. A list of supported languages.

## Notes

- `loadConfig` reads a file and has no database: the zone's second check belongs where the application first connects, once per process.
- The message reads like the ones `loadConfig` already gives.
- Every value accepted today that works keeps working, `UTC` and the default language included.

## Acceptance criteria

- [ ] **AC1**: A malformed language is refused by name.
  - _Verify (unit):_ `src/config.test.ts`: `en_GB` fails with a message that names `language`; `en-US`, `fr` and `pt-BR` pass.
- [ ] **AC2**: A zone unknown to PostgreSQL is refused by name.
  - _Verify (cli):_ with `timezone` set to `US/Pacific`, the server and the scheduler each exit non-zero with a message that names `timezone`; with `Europe/London` and with `UTC` both start.
- [ ] **AC3**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
