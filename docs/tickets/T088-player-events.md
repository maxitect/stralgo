---
id: T088
title: "stralgo knows when you finish watching"
type: feat
milestone: M6
epic: E10
depends_on: []
serial: [host]
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §1.6", "SPEC §4.4", "SPEC §8.1", "SPEC §8.2", "SPEC §10.4", "SPEC §11"]
skills: [zod4]
---

# T088: stralgo knows when you finish watching

## Context

stralgo reads the Stremio library once a day, so it learns of a film the next morning. Since autumn 2026 Stremio can tell an addon when playback starts, pauses and stops, and how far it got ([`definePlayerHandler`](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/api/requests/definePlayerHandler.md)). The maintainer wants to use that, with the daily run catching what no event told (26 December 2026).

## Scope

**In**

- **First, a test of the devices**: which of the household's clients send the events, for a stream of another addon, and with which fields. If none does, the ticket ends there with the findings.
- The manifest names the `player` resource, and a route behind the addon's token takes its events.
- A `stop` at `film_watched_ratio` or later asks for one `sync`, soon after. The library stays the one record of what was watched: an event is a reason to look, and never a watch by itself.
- The daily `sync` stays as it is, and finds whatever no event told.
- `docs/SPEC.md`: the sections above, §1.6 first, which says that an addon is told of no click. `CLAUDE.md`, whose rule on writes in a request gains this one.

**Out**

- Reading the library every few minutes, the `library` events, working out who watched, and the notification (T087).

## Notes

- Stremio neither waits for the reply nor uses it. Answer at once, and let no failure reach the rows.
- Position and duration are strings, in milliseconds. A seek sends the state again, and a pause at the end may come before the stop: many events, one `sync`.
- The app may write the library a little after the event. If `sync` finds no change for the title, look once more some minutes later, and then leave it to the daily run.
- The time of an event says when something was watched on the household's account. Keep no more of it than the request for a `sync` needs, and keep the token out of the logs.
- An installed addon keeps the manifest of its installation. Find out whether the new resource needs a reinstall, and whether that moves the rows on the home board.
- `src/db/job-requests.ts` already runs a job that a page asked for.

## Human steps

1. Approve the deploy, and reinstall the addon if the test shows that it is needed.
2. On each device (TV, phones, desktop), start, pause and stop a title, and play the end of another. Say which device and when.

## Acceptance criteria

- [ ] **AC1**: It is known which devices tell.
  - _Verify (human):_ a table of the household's clients by kind: each event seen or not. No address, version of the host or title in the report.
- [ ] **AC2**: Finishing is noticed.
  - _Verify (unit):_ a stop near the end asks for one `sync`, one early on asks for none, and ten events in a minute ask for one. _Verify (human):_ on a device that sends events, a finished title is in the library within minutes.
- [ ] **AC3**: A missed event costs nothing.
  - _Verify (unit):_ with no event, the daily run finds the title as today, and one found already is not counted twice.
- [ ] **AC4**: The route is safe.
  - _Verify (api):_ a wrong token gets what the catalog gives it, a malformed event writes nothing, and the rows are served as before.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
