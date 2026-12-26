---
id: T088
title: "stralgo knows when you finish watching"
type: feat
milestone: M6
epic: E10
depends_on: []
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §1.6", "SPEC §4.4", "SPEC §8.1", "SPEC §8.2", "SPEC §10.4", "SPEC §11"]
skills: [zod4]
---

# T088: stralgo knows when you finish watching

## Context

stralgo reads the Stremio library once a day, so it learns of a film the next morning. Since autumn 2026 Stremio can tell an addon when playback starts, pauses and stops, and how far it got ([`definePlayerHandler`](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/api/requests/definePlayerHandler.md)). The maintainer wants to use that, with the daily run catching what no event told (26 December 2026).

## Scope

**In**

- A count, for the admin, of the events that came in by kind and day, so that it can be seen which devices tell. The devices are tried after the deploy.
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

## After the deploy

Nothing here holds up the build or the merge.

1. The addon is installed again, if the build found that it needs to be.
2. On each device (TV, phones, desktop), a title is started, paused and stopped, and the end of another is played. The page of jobs or the log shows which devices told.

## Acceptance criteria

- [ ] **AC1**: Events are taken in and counted.
  - _Verify (api):_ requests in the exact form that `stremio-core` sends, for a film and an episode, are counted by kind. _Verify (code):_ the form is quoted from its source with the version read.
- [ ] **AC2**: Finishing is noticed.
  - _Verify (unit):_ a stop near the end asks for one `sync`, one early on asks for none, and ten events in a minute ask for one.
- [ ] **AC3**: A missed event costs nothing.
  - _Verify (unit):_ with no event, the daily run finds the title as today, and one found already is not counted twice.
- [ ] **AC4**: The route is safe.
  - _Verify (api):_ a wrong token gets what the catalog gives it, a malformed event writes nothing, and the rows are served as before.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
