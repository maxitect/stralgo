---
id: T157
title: "Install the addon in Stremio with a button"
type: feat
milestone: M6
epic: E10
depends_on: [T145, T154]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §8.3", "SPEC §10.5", "SPEC §11"]
skills: [zod4]
---

# T157: Install the addon in Stremio with a button

## Context

The maintainer asked on 2 January 2027 whether signing in to Stremio within the app could take the place of the addon's secret address. It cannot: Stremio's clients tell an addon nothing about the account that calls, so the address has to say whose rows to serve. What can go is the work of building, copying and pasting it.

Today `/start` tells the first household's admin to put the address together from `deploy/.env`. An invited household's admin is shown theirs once, to copy. Stremio's app opens an address that begins with `stremio://` in place of `https://` and offers to install that addon.

## Scope

**In**

- A button _Install in Stremio_ on `/start`, for the admin of the first household and of an invited one.
- The address to copy stays beside it, for a device without the app.

**Out**

- Installing through the connected Stremio key. As far as is known, its API replaces the whole list of addons at once, so stralgo would have to read the other addons' addresses, which may hold a debrid key (CLAUDE.md, _Privacy and secrets_), and a mistake could remove them.
- Keeping an invited household's token in a form that can be read back. Its hash alone is stored, as now.
- Saying whether the addon is installed.

## How it is built

1. **The link** is the addon's address with its scheme replaced by `stremio:`. It is made in `web/src/lib/stremio-links.ts`, beside `appLink`. Check the form in the present documentation of the addon SDK, and in `stremio-core` what scheme the app then calls the addon on. Where that would not reach the instance, as on `http://localhost`, show the address without the button.
2. **An invited household** gets the button where its address is shown, for as long as it is shown. Afterwards _Make a new address_ gives both again, with the warning there is now.
3. **The first household** taps _Show the address_ and gets the same panel. `POST /api/start/addon` answers with the address made from `ADDON_TOKEN`, where it answers 404 today. Nothing is made or replaced, so it may be asked for again, and `again` changes nothing: this token is changed on the server alone. The text about `deploy/.env` goes.
4. **This changes a rule.** SPEC §10.5 says that no page shows the token. It becomes: the addon's address is shown to the household's admin alone, when they ask. An admin's session then gives the token too, which opens only the rows that the admin sees already, and the players' events. It is a decision of §11.
5. **The token stays out of everything else**: it is in the reply to that `POST` and in the page's memory. It is not in `GET /api/start`, browser storage, a log, or the address of a page. The reply is not to be cached.
6. **A browser does not say whether an app took the link.** The panel says plainly what to do if nothing opens: copy the address and paste it in Stremio under Addons.

## Human steps

1. On a phone or computer signed in to the household's Stremio account, tap the button on the production instance and confirm in Stremio. Installing the same address again must leave one addon, not two.

## Acceptance criteria

- [ ] **AC1**: The link is right.
  - _Verify (unit):_ an HTTPS address gives the `stremio://` one with the same host, port and path; an address that the app could not reach gives none.
- [ ] **AC2**: The first household's admin gets its address, and nobody else does.
  - _Verify (api):_ with `signedInApp`, the admin's `POST /api/start/addon` gives the address with `ADDON_TOKEN`, twice the same; a member, the system admin and a caller with no session are refused as `src/auth/access.ts` has it. An invited household's admin never gets the first's.
- [ ] **AC3**: An invited household's address is still shown once.
  - _Verify (api):_ the tests there are for it pass unchanged: a second ask answers 409, and `again` replaces the token.
- [ ] **AC4**: The token is nowhere else.
  - _Verify (api):_ `GET /api/start` and the request log do not hold it, and the reply to the `POST` has `Cache-Control: no-store`.
- [ ] **AC5**: The page works for both households.
  - _Verify (browser):_ at 390×844 and in a wide window, the button's link and the address to copy are shown after the tap, and the console shows no violation of the content security policy.
- [ ] **AC6**: Stremio installs it.
  - _Verify (human):_ the human step above. Handed back.
- [ ] **AC7**: The documents agree.
  - _Verify (code):_ SPEC §8.3, §10.5 and §11 and the installation part of `deploy/README.md` say what the page does.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
