---
id: T105
title: "More about a title, its own card from the search, and a link to IMDb"
type: feat
milestone: M6
epic: E10
depends_on: [T103]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.9"]
skills: [zod4]
---

# T105: More about a title, its own card from the search, and a link to IMDb

## Context

A card on _Rate_ shows a picture, the name, the type, the year and the genres. That is often too little to remember a title by, or to say whether one would watch it. The maintainer wants a link to its page on IMDb, its IMDb rating, a few genres, the director and the cast (28 December 2026). All of it is stored already.

A title found by the search can only be rated in its small row, where one cannot always tell whether it is the one that was meant. The maintainer wants to open it as a full card, and to keep the quick answers in the row.

## Scope

**In**

- **Every title has a page of its own**, with an address, that every member can open from anywhere: at the top the picture and the facts below, then the answers of _Rate_ with the one given before. It has room for a part _Watch_, which T109 and T110 fill, and T116 decides which tab is marked. Where this ticket says "card" for a title that was opened, it means this page.
- **On the page and on a card about one title, the name is a link to its page on IMDb**, `https://www.imdb.com/title/<id>/`, opened in a new window: _Rate_, _Would you watch these?_ and Home's questions. It looks like a link and says to a screen reader that it opens IMDb in a new window.
- **In a list, a tap on the picture or the name opens the title's own card**: the results of the search on _Rate_, _Your answers_, _Rows_, _Who watched what_ and the notification centre. The card is that of _Rate_, with all it says, the answers, the answer given before, and the link to IMDb.
- **The quick answers in the row of a result stay** as they are.
- **Closing the card leads back** to the same results, with the same words in the field and at the same place, and an answer given on the card shows in the row. The back gesture of the phone closes it too.
- **A card about one title says more**: the IMDb rating with its number of votes, up to three genres, the running time or the number of seasons, the director of a film or the creator of a series, and the first three of the cast.
- Lists and sheets, where room is short, get the rating beside what they show.
- `docs/SPEC.md`: the sections above.

**Out**

- Reading anything from IMDb's site, trailers, and where a title can be watched. The overview: say in the report whether there is room for it behind a tap.

## Notes

- **The cards do not scroll, and the buttons stay where they are**, at 390×664 as well (T081, T085). Fix the number of lines for every card, whatever a title has: two short lines are likely, such as "8.2 on IMDb (640K) · 2 h 36 min" and "Phil Lord · Ryan Gosling, …", cut off where they are too long. The picture gives way if something must.
- On _Rows_ a tap shows a title's score and breakdown today: keep that, and lead from there to the card. A link has a height of 44 px, as the guide asks.
- The deck on _Rate_ keeps its own card and its order while another title is open. The title's page has an address, so that a notification or a link can lead to it. Every navigation is a page load here, and coming back must find the search as it was: its words may be in the history's state, and in no address.
- The answers of the card go through `web/src/deck/`, offline as well, as those of the row do. By T103 it offers those that are right for the viewer.
- A result that comes from the look-up at TMDB is not in the catalogue yet, and has little to show: it keeps its row, and can be opened once it was added.
- In the installed app a link to another site opens in a sheet of its own on an iPhone. Coming back must find the same card, with nothing answered and nothing lost.
- `rel="noreferrer"`: IMDb need not know where the visit comes from. The content security policy says nothing against a link, and no picture or script comes from IMDb.
- The rating comes from `imdb_ratings`, and its notice stands on _About_ (SPEC §10.9). Read again what the notice asks for where a rating is shown.
- _Would you watch these?_ shows a rating already, and compares versions blind (T083): what is added is a fact about the title and tells nothing about the version. Check that it holds.
- A title with no rating, no director or no cast shows what there is, with no empty label.
- `readTitleCards` in `src/db/opinions.ts` feeds most of these pages. The rate deck loads 24 cards at once: watch the size of the reply and the time of the query.
- _Tastes_ shows posters without names: T102 decides about those cards, and a link from its posters is not part of this.

## After the deploy

Nothing here holds up the build or the merge.

1. In the installed app on a phone, a title is searched for, opened, looked up on IMDb and rated, and closing it leads back to the results.

## Acceptance criteria

- [ ] **AC1**: The link is there.
  - _Verify (browser):_ on each card named above, a tap on the name opens the right page of IMDb in a new window, the card stays, and nothing is answered. A keyboard reaches it.
- [ ] **AC2**: A title found can be opened.
  - _Verify (browser):_ at 390×844, a result is opened from the search, rated on its card and closed, by the button and by going back: the same results are there, the row shows the answer, and the deck behind has not moved. The row's quick answers work as before. The same from each list named above.
- [ ] **AC3**: The facts are right.
  - _Verify (db):_ for ten films and ten series, rating, votes, genres, length, director or creator and cast are those that are stored. _Verify (unit):_ a title that lacks each of them.
- [ ] **AC4**: Nothing moves.
  - _Verify (browser):_ at 390×664, 390×844, 375×667 and 1280×800, in Chromium and WebKit, light and dark, no card scrolls and the buttons keep their place, with a long name and a long cast.
- [ ] **AC5**: Still blind.
  - _Verify (api):_ no reply of _Would you watch these?_ tells the version.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
