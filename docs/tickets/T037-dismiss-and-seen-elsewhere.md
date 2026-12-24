---
id: T037
title: 'Dismiss and "seen elsewhere"'
type: feat
milestone: M5
epic: E8
depends_on: [T031, T034]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §8.3", "SPEC §6.1", "SPEC §5.1", "SPEC §5.2", "SPEC §5.3", "SPEC §10.3", "SPEC §10.8", "SPEC §9.1"]
skills: []
---

# T037: Dismiss and "seen elsewhere"

## Context

Every signal so far is implicit, and implicit signals misread: a film finished and disliked counts as liked (`PLAN §7`). The Dismiss page (`SPEC §8.3`) gives the household three explicit corrections. Its buttons are built from the configured viewers.

## Scope

**In**

- Migration: `dismissals` (title, created time), for "Not for us" alone. `title_opinions` (T046) and `external_watches` (T020) already exist.
- Dismiss page at `/{token}/admin/dismiss`: today's rows and a search of the local `titles` pool. Each title offers "Not for {viewer}" once per configured viewer, "Not for us" only when two or more viewers are configured, and "Seen elsewhere" with an audience picker built from configuration (any non-empty set of viewers; with one viewer there is no picker). A list of recent actions, each with an undo.
- **Not for {viewer}** (viewer `v`). Writes `v`'s answer to `title_opinions`, not a `dismissals` row: _disliked_ for a played library title whose audience includes `v` or that nobody has labelled, _not interested_ otherwise, as the Rate page offers them (`SPEC §8.3`). It writes only where `v` has no answer, a skip or _interested_: a _favourite_, _liked_, _disliked_ or _not interested_ answer already keeps the title out of `v`'s rows and says more, so the button is not offered there and a `POST` changes nothing. Eligibility and profile follow from the answer (T047): the title leaves every row that serves `v`, stays eligible for the others, and is an anti-exemplar for `v` alone. Its undo puts back the skip or _interested_ it replaced (kept in `opinion_dismissals`), or removes the answer when there was none; an answer given since on the Rate page stays.
- **Not for us.** Eligibility: the title leaves the rows that serve all viewers together: _For Us_, _Because You Watched_ and picks made for `us`. It stays eligible for each viewer's own row. Profile: no change; no viewer has said they dislike it.
- **Seen elsewhere** (audience `a`). Writes one `external_watches` row per viewer in `a`, for any title in the pool. The Label page already does this for library titles (T021), and the profile already reads the rows (T022). Eligibility: the title leaves every row, as a watched library title does.
- Dismissals become engine inputs, and external watches and answers become eligibility inputs. `rebuild` loads them.
- The curator's dismissed-titles inputs, left empty by T033 and T034, receive real rows.

**Out**

- Adding a title that is missing from the pool (a follow-up ticket; the page says so when a search finds nothing). Conversion statistics (T038). Tuning `seen_elsewhere_engagement` and the `opinion_*` values (T041).

## Notes

- `SPEC §10.3` already lists `dismissals`. Update `SPEC §6.1` and `§8.3` where the behaviour here is more exact than its text.
- The admin token identifies nobody, so the viewer is chosen on the page (`SPEC §8.3`). Button labels use the configured display names; handlers receive slugs and reject one that is not configured.
- With one viewer, _Because You Watched_ serves that viewer, "Not for us" does not exist, and a `POST` for it is rejected.
- Handlers write a row and redirect. They never call the engine; the change shows after the next `rebuild`.

## Acceptance criteria

- [ ] **AC1**: Each action writes its row and undo removes it.
  - _Verify (api):_ with Alex and Sam configured, three `POST`s to `http://localhost:5037/<token>/admin/dismiss` (not for Alex, not for us, seen elsewhere by both) return a redirect. _Verify (db):_ `title_opinions` holds one row for Alex, `dismissals` one row and `external_watches` two; after undoing "not for us", `dismissals` holds none. "Not for Alex" on a title Alex answered _favourite_ leaves that answer, and on a played title labelled for Sam alone writes _not interested_.
- [ ] **AC2**: The page follows configuration.
  - _Verify (api):_ with Alex and Sam, the page offers "Not for Alex", "Not for Sam", "Not for us" and a picker with both viewers. With Alex alone it offers "Not for Alex" and "Seen elsewhere", no "Not for us" and no picker; a `POST` for "not for us" or for viewer `sam` is rejected and writes nothing.
- [ ] **AC3**: Eligibility follows each action, and each rule has a test that fails without it.
  - _Verify (unit):_ `src/engine/eligibility.test.ts`: a title answered "not for Alex" is absent from _For Alex_ and _For Us_ and present in _For Sam_; a "not for us" title is absent from _For Us_ and present in both viewer rows; a seen-elsewhere title is absent from every row. With one viewer, a dismissed title is absent from _For You_ and _Because You Watched_. A property test shows such a title never appears in a row serving that viewer.
- [ ] **AC4**: Profiles follow each action.
  - _Verify (unit):_ `src/engine/profile.test.ts`: a library title flagged watched and answered "not for Alex" is in Alex's anti-exemplars, absent from Alex's exemplars, and still in Sam's when its audience holds both; a seen-elsewhere title is an exemplar for each viewer in its audience; "not for us" changes no profile.
- [ ] **AC5**: A dismissal reaches the catalog after a rebuild.
  - _Verify (cli):_ dismiss the first title of the fixture _For Us_ row for Alex, run `pnpm job rebuild`. _Verify (api):_ the _For Us_ and _For Alex_ catalogs no longer contain its id.
- [ ] **AC6**: Ranking quality is unchanged when `dismissals` is empty.
  - _Verify (backtest):_ `pnpm backtest` before and after the change; the two reports (engine and three baselines, per viewer) are equal.
- [ ] **AC7**: The spec matches the behaviour.
  - _Verify (code):_ `SPEC §6.1` and `§8.3` describe the eligibility effects above.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
