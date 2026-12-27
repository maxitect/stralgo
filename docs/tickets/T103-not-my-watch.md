---
id: T103
title: "What somebody else watched, I may not have seen"
type: fix
milestone: M6
epic: E10
depends_on: [T082, T096]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §5.4", "SPEC §6.1", "SPEC §8.3"]
skills: []
---

# T103: What somebody else watched, I may not have seen

## Context

The account is shared, so a title that was played was watched by somebody, and not by everybody. _Rate_ forgets this: for a title that is labelled as watched by one viewer alone, the other viewer is offered the _I've seen it_ answers only, and cannot say that they would or wouldn't watch it. The maintainer met this on a series that only the other viewer has watched (28 December 2026). An answer given that way is false, and it shapes the profile.

The buttons of _Who watched what_ also cannot be read once one is chosen.

## The cause

- `played` on a card of _Rate_ is `hasPlayed(item)`, a fact about the household (`rateSearch` and `rateAnswers` in `src/api/rate-questions.ts`). `allows` in `web/src/pages/rate.tsx` takes it for a fact about the viewer and removes _I'd watch it_ and _Wouldn't watch it_. The audience is never read there. The lists _From the library_ leave such a title out, so it is met in the search and in _Your answers_; _Look again_ reads no audience either.
- In `src/api/why-not.ts` a title that was played is "seen" for every viewer, and the search says so.
- `WhoButtons` (`web/src/components/who-buttons.tsx`) gives a chosen button the background `secondary` and leaves it the text colour of `primary-foreground`: a contrast of 1.3 to 1 in the dark and 1.24 in the light, where 4.5 is needed. With `foreground` it is 12 and 13.6.

## Scope

**In**

- **One rule for "this viewer has seen it"**, in one place, used by every list, the search, _Your answers_ and _Look again_: they are in the audience, or rated it as seen, or marked it as seen before. With one viewer, what was played is theirs, as today.
- **A viewer who is not in the audience** gets all the answers, _I'd watch it_ and _Wouldn't watch it_ among them. The card says who watched it, so that the question is clear.
- **A title that nobody has labelled** gets all the answers as well, since nobody knows. An answer that says "not seen" is also an answer to "did you watch this?", and asks who did, as _I didn't watch this_ does.
- **An answer that turns out false can be mended**: where a viewer rated a title as seen and is not in its audience, _Rate_ asks about it once more, with every answer. Nothing is deleted or changed without them.
- **_I'd watch it_ counts**: a title that only others have watched may come into the own row of a viewer who said so. It stays out of the shared rows.
- **The chosen button can be read**, in the light and in the dark, on every page that uses it.
- `docs/SPEC.md`: the sections above.

**Out**

- Who watched what, which is right as it is stored, and guessing an audience.

## Notes

- Rating a title as seen while not in its audience is no fault by itself: it may have been seen elsewhere. So ask, and never remove by yourself.
- In the local copy of the library (answers up to 26 December 2026) no such rating was found among 141 labelled titles; 56 titles have one viewer alone. Production may differ: the report gives the query for the maintainer to run.
- The rule `library` of `src/engine/eligibility.ts` takes a watched title out of every viewer's rows, whoever watched it. Lift it only for the viewer who said _I'd watch it_ and is not in the audience; what an unseen title without an answer does stays as it is.
- `outplayed` in `src/engine/profile.ts` already asks whether the play was theirs: follow it.
- The offline deck sends answers later: the server must take _I'd watch it_ for a played title, and does so today.
- Look at every use of `aria-pressed` and of `variant="answer"` for the same fault, and add a check of the contrast of chosen buttons to the browser script: axe ran on these pages without a button chosen, or did not report it. Find out which.
- Test with one viewer, with two and with three.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer searches on _Rate_ for a series that only the other viewer has watched, and can say that they would or wouldn't watch it.
2. They look through what _Rate_ asks about once more, if anything.

## Acceptance criteria

- [ ] **AC1**: Not my watch, not my rating.
  - _Verify (unit):_ for a title watched by Sam alone, Alex is offered every answer in each list, the search and _Your answers_, and Sam the seen ones. The same for an unlabelled title, and with one viewer as before.
- [ ] **AC2**: It works on the page.
  - _Verify (browser):_ at 390×844, Alex finds such a title, reads who watched it, answers _Wouldn't watch it_, changes it and undoes it. The audience does not change.
- [ ] **AC3**: _I'd watch it_ acts.
  - _Verify (unit):_ the title may then enter Alex's row, never Sam's and never a shared one.
- [ ] **AC4**: False answers are asked about, not removed.
  - _Verify (unit):_ a seen rating by somebody outside the audience is asked about once, and stays until it is answered.
- [ ] **AC5**: It can be read.
  - _Verify (browser):_ a chosen button has a contrast of at least 4.5 to 1 on every page, in the light and in the dark, and axe finds nothing with a button chosen.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
