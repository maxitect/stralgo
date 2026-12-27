---
id: T102
title: "Fuller cards on Tastes: six posters, and the faces of people"
type: feat
milestone: M6
epic: E10
depends_on: [T081, T082]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §4.1", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [zod4]
---

# T102: Fuller cards on Tastes: six posters, and the faces of people

## Context

On a phone a card of _Tastes_ shows three posters in one row, with a large empty space above them. A person is shown by the posters of what they made, although a well-known actor is known by their face. The maintainer wants six posters in the space that is there, and a large picture of the person, in the way that _Rate_ shows a title (28 December 2026).

## Scope

**In**

- **Six posters**, in two rows of three, on the cards of genres, concepts, universes, studios and channels, wherever the height allows it. Where it does not, three, as today.
- **A person who is known by their face gets one large picture** from edge to edge, as the art on _Rate_: no taller than wide, with the face in view. The titles they are known for stay in text under the name.
- **A person who is known by name rather than by face keeps the posters**, six where they fit: most directors, writers and creators, and anyone with no photo.
- The same picture for a person in the search and in _Your answers_, wherever these show one.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- _Rate_ and _Would you watch these?_, which show one title and fill the space already, and which people are asked about.

## Notes

- `POSTERS = 3` in `src/api/tastes-questions.ts`. The card's room for pictures is what is left between the tabs and the name. At 390×844 a second row fits; at 390×664, a browser with its bars, it very likely does not. Let the height decide, in CSS, and load ahead only the posters that are shown.
- Nothing may scroll, and the buttons stay where they are from card to card, as T081 and T085 left them. A card with four or five examples must look meant.
- Six examples must still be typical ones: read the sixth for a sample of categories, the small ones above all.
- **Photos come from TMDB** (`profile_path`), whose host the policy allows already. They are portraits of 2:3, so a square cut from the top part keeps the face. TMDB has no landscape picture of a person. Look up the sizes: `h632` is the largest below the original.
- The photo's path is not stored today. The credits of a title carry it, so new titles bring it at no further request. On 27 December 2026 the catalogue held 78,449 people, 13,373 of them in three titles or more: fill in those who can be asked about, within TMDB's limits, and the rest as their titles are read again.
- **Known by face or by name?** Decide it from the data: whether most of their titles in the catalogue have them in the cast or behind the camera, and how high they are billed. Somebody who does both, as an actor who directs, counts as a face if they are often billed high. Try the rule on 50 well-known people of each kind, read by hand, and list in the report who comes out wrong.
- A photo that does not load gives way to the posters, as the art on _Rate_ gives way to the poster.
- The photo's text alternative is the person's name. The photo leaves with TMDB's notice on _About_, as the others do.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer looks at a few cards of each tab on their phone, in the installed app and in the browser.

## Acceptance criteria

- [ ] **AC1**: The space is used.
  - _Verify (browser):_ at 390×844 and in the installed app's size six posters show, at 390×664 and 375×667 three or six without scrolling, and the buttons do not move from card to card. In Chromium and WebKit, light and dark, and at 320×568 and 1280×800.
- [ ] **AC2**: A known face is shown.
  - _Verify (browser):_ an actor's card shows the photo from edge to edge with the face in view, on 20 people with real photos. _Verify (unit):_ a director, a person with no photo and one whose photo fails get posters.
- [ ] **AC3**: The rule is right.
  - _Verify (db):_ of 50 actors and 50 directors or creators who are well known, at least 9 in 10 come out as a person would say, and the others are listed.
- [ ] **AC4**: The photos arrive and cost little.
  - _Verify (db):_ after the job, the share of askable people with a photo. _Verify (unit):_ a second run asks for nothing again, and a failure leaves the rest of the chain running.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
