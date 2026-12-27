---
id: T104
title: "A minute to check a film is not watching it"
type: fix
milestone: M6
epic: E10
depends_on: [T103]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §5.1", "SPEC §5.4", "SPEC §6.1", "SPEC §8.3", "SPEC §9.2", "SPEC §11"]
skills: []
---

# T104: A minute to check a film is not watching it

## Context

The maintainer played the first minute of a new film to see whether a good copy was out, and was asked what they thought of it (28 December 2026). stralgo takes any play, however short, for a watch.

## The cause

- `hasPlayed` in `src/engine/engagement.ts` is true from the first second. `openQuestions` in `src/api/who-questions.ts` asks about every title for which it is, and takes every film for over: Home asks at once who watched it and how it was, even half way through.
- The notification centre waits until a film is finished or left, but a film left after a minute counts as left after `film_stale_days = 14`, and is asked about then.
- **It goes further than the question.** After those 14 days a film stopped under a tenth is `sampled`, which weighs −0.3, a mild dislike. And the rule `library` (SPEC §6.1) keeps it out of every row from the first second, so a film that somebody only checked is never recommended to them.
- A series with a minute of its first episode is `dropped_early` after three weeks, which weighs −0.7.

## Scope

**In**

- **A look is no watch.** A film stopped under `film_sampled_ratio = 0.1`, and a series with nothing but such a look at one episode, counts as not watched: no question who watched it or how it was, on Home, in the bell, on the phone, on _Rate_ or on _Who watched what_.
- **It says nothing about taste**: its engagement is neutral, and it can be recommended like any title that nobody has seen.
- **Home asks how a film was once it is finished**, and not while it is under way. "Finished" is `film_watched_ratio = 0.8`, as elsewhere.
- **A film left part way**, between the two, is asked about once it was left for `film_stale_days`, and the question says so and can be answered with "I didn't finish it", which keeps today's weight for a film that was given up.
- Questions that wait today and fall under the rule go away by themselves.
- **A skip given after a look does not last.** Today a skip ends the question for good. Where a title was skipped, or its question cleared from the bell, while it had only been looked at, it is asked about again once it is finished.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Marks by hand (T096), and answers that people have given: a rating stands, whatever was played.

## Notes

- Take one test for "this was a look", in the engine, and use it wherever `hasPlayed` or `wasPlayed` stands for "somebody watched this". Search for each use and say in the report which it is. T103 puts "this viewer has seen it" in one place: build on it.
- Stremio's fields: `timeOffset` is the position and goes back to 0 at the end or with a mark, `timeWatched` and `overallTimeWatched` add up the time. Somebody who jumps to the middle to check the picture has a late position and little time: weigh both. A `duration` of 0 is not known yet. A film played before and looked at again stays watched.
- The player events (T088) bring a `sync` only for a finished title, so they change nothing here.
- Of 36 films with a play in the local copy of the library, 3 were stopped under a twentieth, none between that and a fifth, 3 between a fifth and four fifths, and 30 finished. So the limit is not delicate, and few titles move.
- Changing what a `sampled` title weighs is a change of the engine: run `pnpm backtest --anonymise` and give both results. With so few titles no difference is expected. Take the change for being right, and only a clear loss speaks against it.
- A film that was only looked at and is recommended again may be one that the person has just decided against. It costs one tap to say _Wouldn't watch it_.
- "I didn't finish it" may need a value of its own, or may be the present _I didn't like it_ or a skip with the engine's own judgement: choose the simplest that keeps the answer honest, and no migration if it can be avoided. If one is needed, say so and set it.
- Test with one viewer and with two.

## After the deploy

Nothing here holds up the build or the merge.

1. The question about the film that was only checked is gone from Home and from the bell.
2. A film is started for a minute: no question comes, that day or later.

## Acceptance criteria

- [ ] **AC1**: A look asks nothing.
  - _Verify (unit):_ a film at one minute of two hours, and a series at one minute of its first episode, give no question on Home, in the bell, on _Rate_ or on _Who watched what_, on the day and 30 days later, and no notification.
- [ ] **AC2**: A look says nothing.
  - _Verify (unit):_ its engagement is neutral after 30 days, and it is eligible for every row.
- [ ] **AC3**: A film is asked about when it is finished.
  - _Verify (unit):_ at half way nothing is asked, at 80% it is, and one left at half way is asked about after 14 days with "I didn't finish it".
- [ ] **AC4**: A skip after a look does not last.
  - _Verify (unit):_ a film skipped or cleared at one minute is asked about once when it is finished later, on Home and in the bell. One skipped after it was finished is not asked about again.
- [ ] **AC5**: Nothing else moves.
  - _Verify (db):_ on a copy of the real library, the titles whose kind changes, by count and kind, and the rows before and after. _Verify (unit):_ finished, rewatched and marked titles, and given ratings, are as before.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
