---
id: T111
title: "Watched, liked and loved in Stremio, as soon as it is rated"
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

# T111: Watched, liked and loved in Stremio, as soon as it is rated

## Context

Stremio has a _Like_ and a _Love_ on the page of a title. T080 sends what somebody has seen as a watched mark, and the maintainer wants the opinion to go along. They also want both to happen by themselves: everything rated so far once it is switched on, and each new rating at once (28 December 2026). Today T080 waits for the next `rebuild`, about 30 minutes after the last answer, and sends earlier answers only by a command.

## Scope

**In**

- **_Loved it_ and _all-time favourite_ are sent as loved, _liked it_ as liked**, for films and series. The other answers send nothing.
- **One status for the household.** Stremio keeps one for the account and not one for each viewer. The warmest answer counts: loved if anybody loved it, else liked if anybody liked it.
- A changed or undone answer changes or takes back what stralgo sent, and only that. A status that somebody set in Stremio stays as it is, until T115 lets stralgo's answer win.
- **On by default**, the watched marks of T080 as well (the maintainer's decision, 28 December 2026, which changes D40). Each has a switch to turn it off. The dry run stays.
- **It is announced before it starts.** A new item in the notification centre of the admin says that ratings now go to Stremio, how many titles that is, what cannot be told apart afterwards, and where to switch it off. Sending starts a day after the item is there, or at once with _Start now_. New instances are told in the guided setup.
- **At once.** A new, changed or undone answer reaches Stremio within about a minute: long enough for _Undo_, and with no wait for a `rebuild`. This holds for the watched marks of T080 as well.
- **Everything from before, by itself.** The earlier answers are sent in runs that follow one another until none is left, with the limit of each run and the stop after failures as they are. The page shows how far it is. The command stays.
- **Both switches are on the page _Settings_** (T091), so that nobody has to edit `config.json` on the server: the watched marks of T080 and these.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Reading likes from Stremio as answers. Say in the report what it would take.
- A dislike, which Stremio does not have.

## Notes

- This changes two decisions of T080 (D40), on the maintainer's word: that marks follow the `rebuild`, and that earlier answers need a command. The rest of D40 stands: films alone get a watched mark, a title with any play is never touched, and stralgo's own marks are never read back as watching.
- An instance that has `stremioMarks.enabled` in `config.json`, true or false, keeps what it says. One that says nothing gets the new default, with the announcement and its day.
- An instance with no Stremio key, or whose key is refused, announces nothing and sends nothing until it is connected.
- Requests go through `job_requests`, which the scheduler reads every 15 seconds. It holds them within 30 minutes before a chain: say so, or let these through if they cannot disturb it. A `rebuild` that runs takes its time as well. Many answers in a row make one run.
- No request handler calls Stremio for this.
- On a copy of the library of 24 December 2026, 361 films waited for a watched mark: four runs of 100.
- From `stremio-core`, tag `stremio-core-web-v0.72.0`, commit `e0b1862f`: `POST https://likes.stremio.com/api/send` with `authToken`, `mediaId`, `mediaType` and `status`, which is `liked`, `loved` or null. `GET api/get_status?authToken=…&mediaId=…&mediaType=…` reads it. `src/types/rating/` has them. None of it is documented for others, and the server may behave otherwise: build against a stand-in and prove the rest after the deploy.
- **There is a third status, `watched`, and the player of Stremio sends it by itself** (`src/models/player.rs`). So most titles that somebody finished have one, and it is no opinion: a like or a love takes its place, as it does when somebody taps it in Stremio. Taking ours back puts `watched` there again if it was there before. Find out when exactly the player sends it, and whether it can overwrite a like when a title is played again.
- Read the status before writing. A `liked` or `loved` that is not ours stays. The reading puts the key into an address: that is how the service is made. Keep the address out of every log and error, as T095 does with the key.
- Use the way of T080 from end to end: the intention is stored before it is sent, the key is `stremioKey()`, nothing is sent once the account has changed, redirects are refused.
- Find out whether a like in Stremio is seen by others or feeds anything, and say so in the announcement. If it is seen by others under the account's name, the likes stay off until somebody switches them on, and the report says so.
- By T103 an answer of somebody who has not seen the title is no _seen_ answer, so it sends nothing.

## After the deploy

Nothing here holds up the build or the merge.

1. Within the first day, the maintainer tries one film with the command, as in the checklist of T080, or switches it off.
2. One film that is loved shows as loved on its page in Stremio, on the TV and on the web. Undone, it does not.
3. The earlier ratings arrive by themselves, and the page says when they are done.

## Acceptance criteria

- [ ] **AC1**: An opinion arrives once.
  - _Verify (unit):_ against a stand-in, each answer sends what is written above, a second run sends nothing, and two viewers give one status.
- [ ] **AC2**: It comes at once, and catches up by itself.
  - _Verify (unit):_ an answer is sent within about a minute with no `rebuild`, one undone in that time sends nothing, and ten in a row make one run. 361 earlier answers are sent in runs that follow one another, also over a restart and after a failure.
- [ ] **AC3**: What was set in Stremio stays.
  - _Verify (unit):_ a like or a love that is there already is neither changed nor removed. `watched` gives way to ours and comes back when ours is taken back.
- [ ] **AC4**: Off means off, and the key stays secret.
  - _Verify (unit):_ switched off, nothing is sent and what waits is dropped. No log, error or `job_runs` row holds the key or an address with it.
- [ ] **AC5**: The switches work in the app.
  - _Verify (browser):_ at 390×844 both are switched on and off by the admin, and the next run follows. _Verify (api):_ a member is refused.
- [ ] **AC6**: Nobody is surprised.
  - _Verify (unit):_ after an update nothing is sent for a day, and nothing at all if it is switched off in that time. _Start now_ starts it. The announcement comes once, to the admin alone. A `config.json` that says true or false is obeyed.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
