---
id: T109
title: "Send a title to Stremio"
type: feat
milestone: M6
epic: E10
depends_on: [T105, T108, T116]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §2.3", "SPEC §6.7", "SPEC §8.1", "SPEC §8.3", "SPEC §10.3", "SPEC §11"]
skills: [zod4]
---

# T109: Send a title to Stremio

## Context

Somebody who finds a title in the app, by the search or on a card, has to look for it again in Stremio. The maintainer wants to put a title on the home board themselves, or to open it in Stremio at once (28 December 2026).

## Scope

**In**

- **A row of the household's own**, "Picked by us" or a name of their choice (T091), at the top of the home board. **_Put on the TV_** in the part _Watch_ of a title's page, and in the results of a search, puts it there, first in the row. It is there the next time that the home board loads the row.
- Every member may add a title and take one off. A card says when the title is in the row already, and a page or sheet lists them.
- A title leaves the row once it was watched, by the rule of T104: a look does not count. It says who added it only in the app.
- **After _I'd watch it_ on _Rate_** a small _Put on the TV_ is offered, which can be passed over: rating stays as quick as it is.
- The row stands first on the tab _Watch_ (T116).
- **_Open in Stremio_** in the same part opens the title's page in Stremio on the device in hand: the app where it is installed, or else the web client.
- The row is on the page of T108 like any other. It exists once a title was put in it.
- `docs/SPEC.md`: the sections above, and a decision row in §11.

**Out**

- Opening a title on the TV from the phone (T110).
- Adding the title to the Stremio library, starting playback, and where to watch.

## Notes

- **How soon does it show?** A catalog is cached for 15 minutes and may be served stale for an hour (`Cache-Control`, SPEC §8.1). For this row that is too long: try `no-cache` or a short `max-age`, and find out from the source of `stremio-core` when a client asks again. Say on the button what to expect.
- The addon must be upgraded once in Stremio to have the row. A catalog that is empty is not shown, so the row can be in the manifest from the start: then the first title needs no upgrade.
- The rule "a request handler writes nothing but answers and admin actions" (`CLAUDE.md`): this is a member's own action and joins the exceptions by name.
- It is the household's choice, so no rule of eligibility removes a title from the row: not a _never_, not the rating, not a release at home. It is no answer about taste either, and does not shape the profile.
- The title stays out of the other rows while it stands here.
- Addresses: `stremio:///detail/movie/<id>/<id>` for a film and `stremio:///detail/series/<id>` for the app, and `https://web.stremio.com/#/detail/...` for the web client. Look them up in the present documentation of the addon SDK. A browser does not say whether an app took a link: offer both plainly where it cannot be known.
- The maintainer uses Stremio on the TV and on the web only.
- A title that is not in the catalogue can be added by the look-up first, as on _Rate_.

## After the deploy

Nothing here holds up the build or the merge.

1. The addon is upgraded. A title is put on the TV from a phone, and stands in the first row when the home board is opened again.

## Acceptance criteria

- [ ] **AC1**: It reaches the row.
  - _Verify (api):_ a title that is added is first in the catalog of the row at the next request, one taken off is gone, and one that was added twice is there once.
- [ ] **AC2**: It leaves by itself.
  - _Verify (unit):_ a finished film leaves the row, one that was only looked at stays.
- [ ] **AC3**: It is a choice and no opinion.
  - _Verify (db):_ the profile and the scores are the same before and after. A title that a rule would keep out is in the row all the same.
- [ ] **AC4**: It can be used.
  - _Verify (browser):_ at 390×844 a title is found, put on the TV, seen in the list and taken off, as admin and as member, and _Open in Stremio_ has the right address for a film and a series.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
