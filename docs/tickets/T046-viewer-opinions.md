---
id: T046
title: "Opinions: each viewer rates titles on a page of their own"
type: feat
milestone: M3
epic: E5
depends_on: [T021, T022]
serial: []
migrations: true
own_db: false
requires_human: true
spec: ["SPEC §2.2", "SPEC §8.3", "SPEC §10.3"]
skills: ["zod4"]
---

# T046: Opinions: each viewer rates titles on a page of their own

## Context

Every signal so far is implicit, and a shared library says little about how its viewers differ. On the first real labels, two viewers' whole profiles were almost the same, one viewer had very few titles of their own, dislikes were few, and a title finished and disliked counted as liked. A short set of explicit answers from each viewer, about titles in and out of the library, repairs all of that. This ticket collects the answers. T047 makes the engine use them, before T025, so that taste is scored and tuned on better profiles.

## Scope

**In**

- **Answers.** For a title, a viewer gives one of: _seen, all-time favourite_ (the golden rule of that viewer's taste); _seen, liked_; _seen, didn't like_; _not seen, interested_; _not seen, not interested_; or _skip_, for a title they do not know or cannot judge.
- **Migration** for `title_opinions`: title, viewer, opinion, created and updated time, one row per title and viewer, a foreign key to each. The latest answer replaces the one before. A skip is stored, so that the title is not asked again.
- **One page per viewer** at `/{token}/admin/rate/{viewer}`, by viewer slug. Two people can answer at the same moment on two phones. The page names its viewer in the heading, never shows another viewer's answers and has no switch to another viewer. The admin index links to each viewer's page. An unknown or inactive viewer gives 404. With one viewer there is one page.
- **Fast, and with no end.** The viewers want to get through hundreds of titles quickly. One tap per answer, and the next title appears at once in the same place: the page holds the next titles and their posters ready, saves in the background, and fetches more before it runs out, with no page load in between. Phones use mobile data as well as Wi-Fi: a slow or timed-out request is retried, an unsaved answer is kept on the phone, and a page left open for days, across a deploy, still saves or says that it cannot. Each request carries its own title, answers are sent in order, and one that fails to save is retried and then shown as unsaved, never lost in silence. Each title has its poster, name, year, type and genres. The last answer can be undone, and a list of given answers lets each be changed. A counter shows how many have been given. There is no required number and no last page: questions go on until the pool is used up.
- **Two lists on the page:** _Discover_, titles outside the library, and _From the library_, the titles whose audience includes the viewer, which catches one that was finished and not liked. In the second list only the _seen_ answers and _skip_ are offered for a title that was played.
- **Which titles to ask**, `pickQuestions` in `src/engine/questions.ts`, pure and deterministic. It draws from the `question_pool_size = 3000` titles with the most IMDb votes that are not in the library, so that most are known. The first `question_spread_count = 40` cover the pool as widely as possible in embedding space and are the same for every viewer, so that their answers compare. Later ones go where an answer teaches most: regions with few answers from this viewer, regions where the viewers disagree, and the titles closest to the viewer's favourites. Films and series both appear.
- `pnpm opinions:export` and `pnpm opinions:import`, on the pattern of the labels commands, writing under `.private/labels/` only. An import does not overwrite a newer answer.
- `docs/SPEC.md`: `§2.2` keeps "no star ratings" and says that these few answers are optional: the engine must work with none. `§8.3` and `§10.3` describe the pages and the table.

**Out**

- Using the answers in the engine: profiles, eligibility, the backtest and the T037 edit (T047).
- Star ratings or any finer scale. Rating people (T045). Attribution learning from opinions (T023 may read them later). Answers from inside Stremio. Adding a title that is not in the catalogue.

## Notes

- Reading every vector costs hundreds of megabytes (T017), so the page reads only the question pool's. Like the Label page, it may call the pure engine as it loads; `SPEC §8.3` lists that exception. Measure the page's time and memory with real vectors.
- The two pages are separate for convenience. They share one token, so they are not private from each other; do not claim otherwise.
- T021 found that a fast second tap can answer the next title, and that Back can move an answer. Keep its protection, but not its pause of 600 ms after each page load, which is too slow here: an answer belongs to the title shown when the finger went down, and only a second tap too fast to be meant is dropped.
- Two viewers may write at the same time, about the same title.
- Posters must not leak the token through a referrer. Answers never reach a log.
- No template, route or test names a viewer in code. Fixtures use Alex and Sam.
- Reports are public. They give counts per `viewer-1` and `viewer-2`, never a title with someone's answer.

## Human steps

The viewers answer on the deployed instance, over weeks, on any device.

1. Deploy the merged version. It migrates the database as it starts.
2. Give each viewer the address of their own page, `https://<host>/<token>/admin/rate/<slug>`.
3. Tap one answer per title. Tap **Skip** when you do not know it. Go with your first thought.
4. Answer as many titles as you like in _Discover_ (100 is a good start, and more is better), then look through _From the library_ for anything you finished and did not like. Stop and come back at any time.

## Acceptance criteria

- [ ] **AC1**: Each viewer has a page of their own.
  - _Verify (api):_ with Alex and Sam, `/{token}/admin/rate/alex` and `/{token}/admin/rate/sam` return 200, each with its own viewer's name and answers only; an unknown slug, an inactive viewer and a wrong token return 404. With Alex alone there is one page.
- [ ] **AC2**: An answer is stored once and can be changed.
  - _Verify (api, db):_ a `POST` stores one row; a second with another answer updates it; an invalid answer, viewer or title returns 400 and writes nothing; undo restores the state before. Simultaneous answers by both viewers on one title store two rows.
- [ ] **AC3**: Fast taps and Back never answer the wrong title.
  - _Verify (browser):_ at phone width, a double tap stores one answer, for the title that was shown, in Chromium and WebKit. Fifty deliberate answers at two per second are all stored, each for its own title, and a failed save is retried and shown.
- [ ] **AC4**: The questions are well chosen.
  - _Verify (unit):_ `src/engine/questions.test.ts`: the same input gives the same list; the first block is the same for both viewers and covers every group of synthetic vectors; no title already answered, skipped or in the library appears; later questions favour a region where the viewers disagree.
- [ ] **AC8**: Answers round-trip between databases.
  - _Verify (cli):_ export, then import into another database, gives equal rows; an unknown viewer or answer in the file writes nothing.
- [ ] **AC9**: The viewers can answer on the deployed instance. This does not hold up the merge.
  - _Verify (human):_ after the deploy, each viewer opens their page on their phone and answers. The report gives the host steps; counts per `viewer-<n>` follow with T047.
- [ ] **AC10**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
