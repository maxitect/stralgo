---
id: T123
title: "A rating given by mistake can become I'd watch it"
type: fix
milestone: M6
epic: E10
depends_on: [T103, T104, T120]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §5.4", "SPEC §8.3"]
skills: []
---

# T123: A rating given by mistake can become I'd watch it

## Context

A viewer who once rated a title they have not seen cannot say that they would watch it: the search, _Your answers_ and the title's page offer the seen answers alone. The maintainer met this on a film that was opened for a few minutes and never watched (28 December 2026). One viewer had answered _Didn't like it_ at a time when a played title offered nothing else, and was held to a rating. The other had skipped it, and could say _I'd watch it_.

## The cause

- `hasSeen` in `src/engine/seen.ts` is true for a viewer whose own answer is a seen one. `cards` in `src/api/rate-questions.ts` sends that as `seen`, and `allows` in `web/src/deck/rate-answers.tsx` then removes _I'd watch it_ and _Wouldn't watch it_. So a rating locks itself in, on any title, played or not.
- `isDoubtful` lifts the lock only where others are said to have watched and this viewer is not in the audience. A title that was only looked at counts as not played (T104), so it is never doubtful, whatever its audience says.
- The way out is hidden: _Take back_ or _Skip_, then open the title again. Until it is opened again the card keeps the old `seen`.
- Where the title was played and the viewer is wrongly in its audience, _I didn't watch this_ is the way out, and it stands on _From the library_ and Home alone.

## Scope

**In**

- **A viewer's own rating never hides the unseen answers.** They are hidden only where something else says that the viewer has seen the title: a play that was more than a look with them in its audience, or their mark of having seen it before. One tap changes _Didn't like it_ to _I'd watch it_, with no taking back first.
- This holds in the search, in _Your answers_, on the title's page and in _Look again_.
- **_I didn't watch this_ also where a title is found**: in the search's card, in _Your answers_' card and on the title's page, for a played title whose audience includes the viewer. It does what it does on _From the library_, undo included.
- **The card follows the answer**: after an answer, _Take back_ or _I didn't watch this_, the answers on offer are the right ones without a reload.
- `docs/SPEC.md`: the sections above.

**Out**

- What `hasSeen` means to the engine, the rows and Stremio: a rating goes on saying that the title was seen.
- Asking again about ratings of titles that were only looked at.
- A title that nobody watched (T124).

## Notes

- What a card offers and whether a title counts as seen are two questions, and today one field answers both. Keep the rule for what is offered beside `hasSeen`, in one place.
- `POST /:viewer/not-watched` refuses a title that is not in `playedTitles()`, a look among them. Such a title needs no _I didn't watch this_, since the unseen answers are on offer.
- With one viewer, what was played is theirs, as today.
- An answer changed from seen to unseen can take a mark or a like away in Stremio (T115). That is right here, and needs no new rule: test that it happens once.
- A mistaken rating can also have marked a film as watched in Stremio, one that was only looked at among them (T111, T115). Check that such a mark, read back by `sync`, does not pass for a watch of the viewers in the audience and hide the unseen answers again.
- Test with one viewer, with two and with three.

## Acceptance criteria

- [ ] **AC1**: A rating can be changed to an unseen answer.
  - _Verify (unit):_ for a title rated _Didn't like it_ that is outside the library, was never played, or was only looked at with the viewer in its audience, every answer is on offer in the search, _Your answers_, _Look again_ and on the title's page.
- [ ] **AC2**: What was watched stays watched.
  - _Verify (unit):_ for a finished title with the viewer in its audience, and for one they marked as seen before, the seen answers alone are on offer, rated or not. With one viewer the same for a title that was played.
- [ ] **AC3**: It works on the page.
  - _Verify (browser):_ at 390×844, Sam finds a film rated _Didn't like it_, taps _I'd watch it_ once, sees it chosen, and still sees it after a reload. Undo or _Take back_ works, and the answers on offer follow each step with no reload.
- [ ] **AC4**: A wrong audience can be mended where it is found.
  - _Verify (browser):_ on the title's page, _I didn't watch this_ takes Sam out of the audience and then offers every answer. If nobody would be left, it asks who watched.
- [ ] **AC5**: The rows follow.
  - _Verify (unit):_ after the change the title is no anti-exemplar of Sam's, and it may enter Sam's rows.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
