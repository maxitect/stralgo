---
id: T116
title: "A tab to pick something to watch"
type: feat
milestone: M6
epic: E10
depends_on: [T105]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §11"]
skills: []
---

# T116: A tab to pick something to watch

## Context

The app has four tabs: Home, Rate, Tastes and More. All of them ask something of the person. What stralgo recommends is on _Rows_, under _More_, for the admin alone. With a page for each title (T105) and ways to send one to the TV (T109, T110), the app also becomes the place to choose what to watch, and that needs a place of its own (the maintainer, 28 December 2026).

## Scope

**In**

- **A fifth tab, _Watch_, in the middle**: Home, Rate, Watch, Tastes, More. **On a phone it is a round button that stands out of the bar**, as many apps have for what matters most (the maintainer's wish, with an example, 28 December 2026): about 72 px across, some 24 px of it above the bar's edge, with a large _Play_ triangle (lucide's `Play`, filled, set a hair to the right so that it looks centred) and no word below. Calm: a circle filled with **the viewer's own colour** (`--viewer`, with `--viewer-foreground` for the icon), as the initial in the header and the mark of the open tab have it, and not with `--primary`; a thin ring in the colour of the page, no glow and no gradient. The other four keep icon and name.
- **Every member can open it**, with the rows that serve them: the shared ones and their own. Rows of another viewer stay with the admin.
- Each row as a line of posters to swipe, with its name, in the order of the home board, and the household's own row (T109) first once there is one. A tap on a poster opens the title's page, which says why it is recommended.
- _In common_ (T112) is linked from here once it exists.
- **Score and breakdown stay for the admin**: on the title's page, behind _Why this?_. _Rows_ under _More_ goes, and its old address leads to _Watch_.
- **Which tab is marked**: on a title's page, a category's page and the search, the tab that one came from stays marked. Opened from a notification or a link, a title's page marks _Watch_, and a category's page _Tastes_.
- `docs/SPEC.md`: §8.3, and a decision row in §11.

**Out**

- Any change of the rows themselves, their order and choice (T108), and playing from the app.

## Notes

- Five tabs at 320 px leave 64 px for each: the names are short and must not wrap. Keep a target of 44 px.
- **Make room for the circle, and not the other way round.** On _Rate_ and _Tastes_ the links _Undo_, _Your answers_ and _Don't know_ stand right above the bar, with _Your answers_ in the very middle, and these pages do not scroll. Move it, for example beside _Undo_, so that the middle of that line is free. Pages that scroll end with enough room below their last line. A message or a sheet at the foot of the page keeps clear of it, or lies above it.
- The circle has a name for a screen reader, since it shows none.
- It rises above the bar and so does the area that takes a tap, but no further than the circle itself.
- When _Watch_ is open it is marked as the others are, by more than its colour, since the circle is there always.
- In a wide window the circle goes, and _Watch_ is a tab like the rest.
- In a wide window the bar stands in the header at a fixed width beside the name and the bell (T086): make room, and look at 900 px and 1200 px.
- The tab that one came from must survive a page load, since every navigation is one. The browser's storage may hold "answers not yet saved and whose pages the admin is on" (`CLAUDE.md`): take a parameter of the address or the history's own state, and give a title's page the same address whatever the tab.
- `UNDER_MORE` in `web/src/components/shell.tsx` and the rules in `src/auth/access.ts` change: what a member may read of the rows is new. A member's reply holds no row, reason or score of another viewer.
- _Would you watch these?_ stays under _More_, and _Not for me_ becomes a button on a title's page as well.
- Posters come from another host and are loaded as they come into view.
- The page reads the latest run as stored, and calls no engine.

## After the deploy

Nothing here holds up the build or the merge.

1. Each member opens _Watch_ on their phone and opens a few titles.

## Acceptance criteria

- [ ] **AC1**: Everybody has it, and sees what is theirs.
  - _Verify (api):_ a member gets the shared rows and their own, and nothing of another viewer's. The admin gets all. With one viewer there is one pair.
- [ ] **AC2**: It is quick to look through.
  - _Verify (browser):_ at 390×844 and 390×664, in Chromium and WebKit, light and dark: rows are swiped sideways, the page does not move sideways, and going back from a title finds the same place.
- [ ] **AC3**: The right tab is marked.
  - _Verify (browser):_ a title opened from each tab, from the search and from a notification.
- [ ] **AC4**: Five tabs fit.
  - _Verify (browser):_ the circle covers no text and no button on any page at 390×664, and every tab can be tapped. At 320, 375, 390, 900 and 1280 px, with a long name in the header, in the installed app's size too.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
