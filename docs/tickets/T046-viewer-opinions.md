---
id: T046
title: "Opinions: each viewer rates titles on a page of their own"
type: feat
milestone: M3
epic: E5
depends_on: [T021, T022, T024, T026]
serial: []
migrations: true
own_db: false
requires_human: true
spec: ["SPEC §2.2", "SPEC §5.1", "SPEC §5.2", "SPEC §5.3", "SPEC §6.1", "SPEC §8.3", "SPEC §9.2", "SPEC §10.3"]
skills: ["zod4"]
---

# T046: Opinions: each viewer rates titles on a page of their own

## Context

Every signal so far is implicit, and a shared library says little about how its viewers differ. On the first real labels, two viewers' whole profiles were almost the same, one viewer had very few titles of their own, dislikes were few, and a title finished and disliked counted as liked. A short set of explicit answers from each viewer, about titles in and out of the library, repairs all of that. It comes before T025, so that taste is scored and tuned on better profiles.

## Scope

**In**

- **Answers.** For a title, a viewer gives one of: _seen, liked_; _seen, didn't like_; _not seen, interested_; _not seen, not interested_; or _skip_, for a title they do not know or cannot judge.
- **Migration** for `title_opinions`: title, viewer, opinion, created and updated time, one row per title and viewer, a foreign key to each. The latest answer replaces the one before. A skip is stored, so that the title is not asked again.
- **One page per viewer** at `/{token}/admin/rate/{viewer}`, by viewer slug. Two people can answer at the same moment on two phones. The page names its viewer in the heading, never shows another viewer's answers and has no switch to another viewer. The admin index links to each viewer's page. An unknown or inactive viewer gives 404. With one viewer there is one page.
- **Fast, and with no end.** The viewers want to get through hundreds of titles quickly. One tap per answer, and the next title appears at once in the same place: the page holds the next titles and their posters ready, saves in the background, and fetches more before it runs out, with no page load in between. Each request carries its own title, answers are sent in order, and one that fails to save is retried and then shown as unsaved, never lost in silence. Each title has its poster, name, year, type and genres. The last answer can be undone, and a list of given answers lets each be changed. A counter shows how many have been given. There is no required number and no last page: questions go on until the pool is used up.
- **Two lists on the page:** _Discover_, titles outside the library, and _From the library_, the titles whose audience includes the viewer, which catches one that was finished and not liked. In the second list only the two _seen_ answers and _skip_ are offered for a title that was played.
- **Which titles to ask**, `pickQuestions` in `src/engine/questions.ts`, pure and deterministic. It draws from the `question_pool_size = 3000` titles with the most IMDb votes that are not in the library, so that most are known. The first `question_spread_count = 40` cover the pool as widely as possible in embedding space and are the same for every viewer, so that their answers compare. Later ones go where an answer teaches most: regions with few answers from this viewer, and regions where the viewers disagree. Films and series both appear.
- **Profile** (`SPEC §5.1` to `§5.3`). An answer is the viewer's own word: for that viewer it replaces the library value and the "seen before" mark, whether higher or lower. New parameters: `opinion_liked = 1.0`, `opinion_disliked = -0.8`, `opinion_interested = 0.4`, `opinion_not_interested = -0.4`. It is dated from the answer. A skip changes nothing. One viewer's answer never touches another viewer's profile.
- **Eligibility** (`SPEC §6.1`): a title a viewer has liked, disliked or is not interested in leaves every row that serves that viewer, and stays eligible for rows that do not. An _interested_ title stays eligible.
- **Backtest** (`SPEC §9.2`). A hidden title's opinions are hidden with it, for every viewer. A second measure per viewer, `opinion order`: hold out a fixed quarter of the viewer's answers, chosen by a hash of the title id, build the profile without them, and report the share of pairs (one liked or interested, one disliked or not interested) that a ranker puts in the right order. 0.5 is chance. Print the counts beside it, and `n/a` where there are too few pairs.
- `pnpm opinions:export` and `pnpm opinions:import`, on the pattern of the labels commands, writing under `.private/labels/` only.
- `docs/SPEC.md`: the sections above. `§2.2` keeps "no star ratings" and says that these few answers are optional: the engine must work with none.
- `T037`: its "Not for {viewer}" now overlaps with an answer. Edit that ticket so that the action writes an opinion instead of a `dismissals` row.

**Out**

- Star ratings or any finer scale. Rating people (T045). Attribution learning from opinions (T023 may read them later). Answers from inside Stremio. Adding a title that is not in the catalogue.

## Notes

- Reading every vector costs hundreds of megabytes (T017), so the page reads only the question pool's. Like the Label page, it may call the pure engine as it loads; `SPEC §8.3` lists that exception. Measure the page's time and memory with real vectors.
- The two pages are separate for convenience. They share one token, so they are not private from each other; do not claim otherwise.
- T021 found that a fast second tap can answer the next title, and that Back can move an answer. Keep its protection, but not its pause of 600 ms after each page load, which is too slow here: an answer belongs to the title shown when the finger went down, and only a second tap too fast to be meant is dropped.
- Two viewers may write at the same time, about the same title.
- Posters must not leak the token through a referrer. Answers never reach a log.
- An answer is given today, but the taste may be old. A liked favourite from long ago counts in full, which is the point.
- With explicit dislikes in the profile, `anti_weight` and the dislike threshold matter more: T025 tunes them.
- Popular titles are easy to rank high, so the pairs measure matters more here than recall.
- No template, route or test names a viewer in code. Fixtures use Alex and Sam.
- Reports are public. They give counts per `viewer-1` and `viewer-2`, never a title with someone's answer.

## Human steps

1. Open your own page on your own phone. The orchestrator gives each viewer an address.
2. Tap one answer per title. Tap **Skip** when you do not know it. Go with your first thought.
3. Answer as many titles as you like in _Discover_ (100 is a good start, and more is better), then look through _From the library_ for anything you finished and did not like. You can stop and come back at any time.
4. Tell the orchestrator when you have both finished.

## Acceptance criteria

- [ ] **AC1**: Each viewer has a page of their own.
  - _Verify (api):_ with Alex and Sam, `/{token}/admin/rate/alex` and `/{token}/admin/rate/sam` return 200, each with its own viewer's name and answers only; an unknown slug, an inactive viewer and a wrong token return 404. With Alex alone there is one page.
- [ ] **AC2**: An answer is stored once and can be changed.
  - _Verify (api, db):_ a `POST` stores one row; a second with another answer updates it; an invalid answer, viewer or title returns 400 and writes nothing; undo restores the state before. Simultaneous answers by both viewers on one title store two rows.
- [ ] **AC3**: Fast taps and Back never answer the wrong title.
  - _Verify (browser):_ at phone width, a double tap stores one answer, for the title that was shown, in Chromium and WebKit. Fifty deliberate answers at two per second are all stored, each for its own title, and a failed save is retried and shown.
- [ ] **AC4**: The questions are well chosen.
  - _Verify (unit):_ `src/engine/questions.test.ts`: the same input gives the same list; the first block is the same for both viewers and covers every group of synthetic vectors; no title already answered, skipped or in the library appears; later questions favour a region where the viewers disagree.
- [ ] **AC5**: Profiles follow the answers.
  - _Verify (unit):_ `src/engine/profile.test.ts`: a finished title answered _didn't like_ is an anti-exemplar for that viewer and still an exemplar for the other; each answer gives its value; a skip changes nothing; with no opinions the profile equals the one before this ticket.
- [ ] **AC6**: Eligibility follows the answers, for the rows that serve that viewer.
  - _Verify (unit):_ `src/engine/eligibility.test.ts`: one test per answer, for a row serving the viewer, one serving the other and a shared one; each fails without the rule.
- [ ] **AC7**: The backtest does not leak answers and reports the new measure.
  - _Verify (unit):_ an opinion on a hidden title reaches no ranker; the measure gives 1 for a perfect order, 0 for a reversed one and `n/a` for too few pairs.
  - _Verify (backtest):_ with no opinions, the existing figures are unchanged.
- [ ] **AC8**: Answers round-trip between databases.
  - _Verify (cli):_ export, then import into another database, gives equal rows; an unknown viewer or answer in the file writes nothing.
- [ ] **AC9**: The viewers have answered.
  - _Verify (human):_ each viewer confirms. The report gives, per `viewer-<n>`, the count of each answer and how far the two profiles now differ, by the measures in T022's report.
- [ ] **AC10**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
