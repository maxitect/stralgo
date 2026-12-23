---
id: T045
title: "People: learned and named favourites in the score"
type: feat
milestone: M3
epic: E6
depends_on: [T016, T020, T027]
serial: []
migrations: true
own_db: false
requires_human: false
spec: ["SPEC §4.2", "SPEC §5.3", "SPEC §6.4", "SPEC §6.9", "SPEC §8.3", "SPEC §9.2", "SPEC §10.3"]
skills: []
---

# T045: People: learned and named favourites in the score

## Context

People follow actors, directors and creators from title to title. The engine barely sees that: the top five cast and the directors are a few words in the embedded text (`SPEC §4.6`), and the `people` source looks up directors and creators only (`SPEC §4.2`). A favourite with nothing in the library cannot be learned at all. This ticket makes people a part of the score, lets each viewer name favourites, and brings their other work into the catalogue.

## Scope

**In**

- **Learned affinity**, in `src/engine/people.ts`. For a viewer and a person: the sum of the exemplar weights of the titles that person is in, less the same sum over anti-exemplars, kept only for a person in at least `people_min_titles = 2` of the viewer's exemplars. A director or creator counts in full, and cast by billing order. Many titles of one franchise, or one long series, must not make its whole cast favourites: count a person once per title, and say how franchises are handled.
- **Component** `people` in the viewer score (`SPEC §6.4`), from 0 to 1, with its own weight `w_people`. A candidate takes its strongest person, plus a small share for each further one, up to the cap. The other weights stay as they are until the backtest has spoken.
- **Named favourites.** A table `favourite_people`: viewer, person, created time, unique on viewer and person. A named person gets the highest affinity whatever the history says. The boost is a parameter, `named_person_affinity`.
- **Admin page** `/{token}/admin/people`: search the stored `people` by name, with the number of titles and a known title or two to tell namesakes apart; add and remove favourites per viewer; and list each viewer's strongest learned people with the titles behind them. It never calls TMDB (`CLAUDE.md`, jobs write and the addon reads).
- **Catalogue.** The `people` source of `expand` also takes named favourites and the strongest learned people, actors included. A title is added only where the person is among the stored cast, directors or creators, so that a guest spot on a talk show does not count. Limits are named constants in `SPEC §4.2`.
- **Reason** (`SPEC §6.9`): when `people` is what lifts a title most, the reason names the person: "With _{name}_" for cast, "Directed by _{name}_" or "Created by _{name}_" otherwise.
- The score breakdown on `recommendation_items` gains `people`, and the Rows page shows it (T031).
- **Backtest:** recall@100 and median rank with and without learned people, at a few values of `w_people`. The learned part keeps a weight above 0 only if it helps at least one viewer and hurts none. Named favourites are a stated wish and are not tested this way.
- `docs/SPEC.md`: the sections above.

**Out**

- Disliked people: a named dislike, or a page for it. Writers, composers and other crew. People in the shared score beyond what each viewer's own score already carries. The dossiers (T032), which can name people in prose.

## Notes

- Films and series count alike: a series can make an actor a favourite who then lifts a film.
- The stored cast is the top five by billing. TMDB may list guests there when the main cast is small (see the report of T010).
- `people` holds only the people of titles in the catalogue. Say on the page what to do when a name is not found.
- The engine stays pure: people, credits and favourites arrive as rows.
- With one viewer the page shows that viewer alone.
- The admin forms follow the pattern of T021's page, and the token never reaches a log, a referrer or a redirect to another host.
- Follow `.claude/rules/database.md`.
- Names in tests, fixtures and documents are invented.

## Acceptance criteria

- [ ] **AC1**: People who recur in what a viewer likes gain affinity, and one title is not enough.
  - _Verify (unit):_ `src/engine/people.test.ts`: a person in two exemplars has a positive affinity and a person in one has none; an anti-exemplar lowers it; a director outweighs a fifth-billed actor with the same titles; the affinity of Alex never depends on Sam's history.
- [ ] **AC2**: A named favourite counts with no history.
  - _Verify (unit):_ a candidate with a named person outscores an otherwise equal one for that viewer, and is unchanged for the other viewer. The component stays in `[0, 1]` for generated input.
- [ ] **AC3**: A favourite is added and removed on the admin page.
  - _Verify (api):_ with two viewers and with one: a search finds a fixture person, a `POST` adds the favourite once, a second `POST` changes nothing, a removal deletes it, an unknown person or viewer is rejected, and a wrong token gives an empty 404.
- [ ] **AC4**: Their other work enters the catalogue.
  - _Verify (unit):_ `src/jobs/expand.test.ts`: for a named actor the `people` source adds the fixture titles where the actor is in the stored cast, and leaves out the one where they appear as a guest. A second run adds nothing.
- [ ] **AC5**: The reason names the person when that is why.
  - _Verify (unit):_ one test per role, and one where taste lifts the title more and the usual reason stands.
- [ ] **AC6**: The weight rests on evidence.
  - _Verify (backtest):_ the report shows the figures per `viewer-<n>` with and without learned people, and `params.ts` and `SPEC §6.4` hold the chosen `w_people`.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
