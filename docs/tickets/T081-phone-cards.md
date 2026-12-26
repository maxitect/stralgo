---
id: T081
title: "On a phone, the title fills the card"
type: feat
milestone: M6
epic: E10
depends_on: [T063]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.9"]
skills: [frontend-design:frontend-design]
---

# T081: On a phone, the title fills the card

## Context

On a phone the card's picture gets what height the answers, tabs and notices leave, and it is a portrait poster in a wide slot, so it is small with empty sides. The TMDB and IMDb notices stand under every page and take part of that height (maintainer, 26 December 2026).

## Scope

**In**

- _Rate_ and _Would you watch these?_ on a phone show landscape art across the width, with the poster where a title has none. The wide window keeps its posters.
- The notices leave the pages of questions for one _About_ page, linked from _More_, with TMDB's logo.
- _Tastes_ on a phone gains the height that this frees.
- The note about changed categories says plainly when nothing is to be done. For one with nothing in its place: the category was removed, the answer to it is no longer used, answers to other categories still count, and there is nothing to do.
- `docs/SPEC.md` §8.3 and §10.9, and `CLAUDE.md`, which says the shell writes the notices under every page.

**Out**

- The desktop layout, the order and wording of the answers, and the rating levels.

## Notes

- Draw two or three versions at phone size (art across the width, art with the poster on it, a larger poster alone), choose the best by AC1 and AC2, and put the others in the report.
- `https://images.metahub.space/background/medium/{id}/img` serves landscape art from a host the content security policy allows already. The one tried was 1920×1080 and 780 kB, against 73 kB for its poster. Look for a smaller size there or at TMDB before adopting it, since a card is preloaded while the last is answered.
- At the same height, 16:9 art covers 2.7 times the area of a 2:3 poster.
- Not every title has art, and some art does not say which title it is. The name stays in text.
- TMDB's FAQ says the attribution must be in an "About" or "Credits" section, and its terms ask for the logo and for the notice to be placed "prominently". Read both again, and IMDb's terms, before moving anything.
- The buttons must stay where they are from one card to the next.

## After the deploy

Nothing here holds up the build or the merge.

1. The maintainer looks at the cards on a phone. A change of taste is a new ticket.

## Acceptance criteria

- [ ] **AC1**: The picture is prominent.
  - _Verify (browser):_ at 390×844 and 375×667, screenshots before and after with the measured area of the picture: at least double on _Rate_, with no scrolling that was not there before.
- [ ] **AC2**: A title without art still has a good card.
  - _Verify (browser):_ the art blocked, then the poster too.
- [ ] **AC3**: It stays quick.
  - _Verify (browser):_ the bytes per card before and after, and the next card's picture loaded before it is shown on a throttled connection.
- [ ] **AC4**: The notices are where the terms ask.
  - _Verify (browser):_ _About_ shows both and the logo, and is one tap from _More_. The report quotes the terms.
- [ ] **AC5**: The note is clear.
  - _Verify (unit):_ the text for a removed category says that nothing is to be done.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
