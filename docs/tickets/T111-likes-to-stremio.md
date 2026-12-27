---
id: T111
title: "Liked and loved in stralgo, liked and loved in Stremio"
type: feat
milestone: M6
epic: E10
depends_on: [T080, T103]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.4", "SPEC §10.3", "SPEC §10.4", "SPEC §10.8", "SPEC §11"]
skills: [zod4, pg-trigger]
---

# T111: Liked and loved in stralgo, liked and loved in Stremio

## Context

Stremio has a _Like_ and a _Love_ on the page of a title. T080 sends what somebody has seen as a watched mark, and the maintainer wants the opinion to go along (28 December 2026).

## Scope

**In**

- **_Loved it_ and _all-time favourite_ are sent as loved, _liked it_ as liked**, for films and series. The other answers send nothing.
- **One status for the household.** Stremio keeps one for the account and not one for each viewer. The warmest answer counts: loved if anybody loved it, else liked if anybody liked it.
- A changed or undone answer changes or takes back what stralgo sent, and only that. A status that somebody set in Stremio stays as it is.
- Off by default, with a switch of its own beside that of T080, the same limit for each run, the same dry run, and earlier answers only by a command.
- **Both switches are on the page _Settings_** (T091), so that nobody has to edit `config.json` on the server: the watched marks of T080 and these.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Reading likes from Stremio as answers. Say in the report what it would take.
- A dislike, which Stremio does not have.

## Notes

- From `stremio-core`, tag `stremio-core-web-v0.72.0`, commit `e0b1862f`: `POST https://likes.stremio.com/api/send` with `authToken`, `mediaId`, `mediaType` and `status`, which is `liked`, `loved` or null. `GET api/get_status?authToken=…&mediaId=…&mediaType=…` reads it. `src/types/rating/` has them. None of it is documented for others, and the server may behave otherwise: build against a stand-in and prove the rest after the deploy.
- **There is a third status, `watched`, and the player of Stremio sends it by itself** (`src/models/player.rs`). So most titles that somebody finished have one, and it is no opinion: a like or a love takes its place, as it does when somebody taps it in Stremio. Taking ours back puts `watched` there again if it was there before. Find out when exactly the player sends it, and whether it can overwrite a like when a title is played again.
- Read the status before writing. A `liked` or `loved` that is not ours stays. The reading puts the key into an address: that is how the service is made. Keep the address out of every log and error, as T095 does with the key.
- Use the way of T080 from end to end: the intention is stored before it is sent, the key is `stremioKey()`, nothing is sent once the account has changed, redirects are refused.
- Find out whether a like in Stremio is seen by others or feeds anything, and say so on the page before it is switched on.
- By T103 an answer of somebody who has not seen the title is no _seen_ answer, so it sends nothing.

## After the deploy

Nothing here holds up the build or the merge.

1. Switched on, one film that is loved shows as loved on its page in Stremio, on the TV and on the web. Undone, it does not.
2. The earlier answers are sent by the command, after its dry run.

## Acceptance criteria

- [ ] **AC1**: An opinion arrives once.
  - _Verify (unit):_ against a stand-in, each answer sends what is written above, a second run sends nothing, and two viewers give one status.
- [ ] **AC2**: What was set in Stremio stays.
  - _Verify (unit):_ a like or a love that is there already is neither changed nor removed. `watched` gives way to ours and comes back when ours is taken back.
- [ ] **AC3**: Off means off, and the key stays secret.
  - _Verify (unit):_ by default nothing is sent. No log, error or `job_runs` row holds the key or an address with it.
- [ ] **AC4**: The switches work in the app.
  - _Verify (browser):_ at 390×844 both are switched on and off by the admin, and the next run follows. _Verify (api):_ a member is refused.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
