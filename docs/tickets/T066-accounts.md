---
id: T066
title: "Accounts: sign in to the pages, the token for the addon only"
type: feat
milestone: M6
epic: E10
depends_on: [T057]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §2.2", "SPEC §8.1", "SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.6", "SPEC §10.8"]
skills: [zod4]
---

# T066: Accounts: sign in to the pages, the token for the addon only

## Context

One token in the address opens the addon and every admin page, and says nothing about who is there. Stremio's clients send no credentials, so the addon must keep its token. The pages need not. The maintainer decided on 25 December 2026 that they get accounts, with registration off, and that this comes before the new interface is built.

## Scope

**In**

- [Better Auth](https://better-auth.com) inside the same app, with its Drizzle adapter: user name and password, sessions in PostgreSQL, no email and no outside service.
- **First visit.** With no account in the database, the pages show one form that creates the admin. It asks for a one-time code that the app writes to its log, so that a stranger who finds the address first cannot claim the instance. Once an account exists the form is gone for good.
- **Registration is off.** The admin creates an account, or an invite link that works once and expires. Nothing else makes one.
- **An account belongs to at most one viewer,** and a viewer to at most one account. A person answers for their own viewer only: Rate, Tastes, their Dossier and _Not for me_. The admin also has the household pages (Label, Rows, Stats, the shared dossier, accounts) and can open the pages of a viewer who has no account.
- **Addresses without the token:** `/`, `/rate`, `/tastes` and so on. The token opens the addon's manifest and catalogs, and no page.
- **Saved links.** An old page address leads to the sign-in page, then to the page it named. Answers still waiting on a phone survive that and are sent after signing in, as that viewer.
- Long sessions on a phone, signing out, and signing out everywhere. The admin sets a new password for others, and a command (`job` style, on the server) does it for the admin.
- `docs/SPEC.md` (the sections above and a decision row in §11), `CLAUDE.md` where it speaks of the token, `deploy/README.md`: first sign-in, adding a person, a lost password, rotating the token.

**Out**

- Sign-in through Google or others, passkeys, a second factor, email, and more than one household per instance. The look of the pages: T061 designs these screens and T062 builds them, so keep these forms simple.

## Notes

- Look up Better Auth's current documentation first (Context7), pin the exact version, and use its own features before writing any. Never write password hashing or session handling by hand.
- Its tables follow `.claude/rules/database.md` as far as the library allows. List any exception in `SPEC §10.3`.
- Its secret comes from the environment through `src/env.ts`, and start-up fails with a clear message without it. `update.sh` and the guide must get an existing instance through that without a broken deploy.
- Cookies: `HttpOnly`, `SameSite`, `Secure` except on `localhost`. Forms and the API are protected against requests from other sites. Attempts to sign in are limited, behind a proxy too. A wrong user name and a wrong password look the same.
- No page or log shows a password, a session, an invite or the token. The one-time code is the single exception, in the log alone, and is useless once used.
- The curator's jobs, `/health` and the addon routes do not change.

## Human steps

1. After the deploy, create the admin account with the code from the log, then an account for each other viewer.
2. Sign in on both phones and check that waiting answers arrived.
3. Decide whether to rotate the token, since old links that hold it were shared. The addon must then be installed again (`deploy/README.md`).

## Acceptance criteria

- [ ] **AC1**: Only the first visitor with the code becomes admin.
  - _Verify (api):_ a wrong code, a used code, and the form after an account exists are refused; two requests at the same moment make one admin; a restart before the first account keeps the way open.
- [ ] **AC2**: Nobody can register.
  - _Verify (api):_ every sign-up route of the library is refused without an invite. An invite works once, not after it expired, and only for the viewer it names.
- [ ] **AC3**: People see what is theirs.
  - _Verify (api):_ a table of every page and every write, for no session, a viewer, another viewer and the admin, with the expected and the actual answer. With one viewer and with two.
- [ ] **AC4**: The token opens the addon and nothing else.
  - _Verify (api):_ the manifest and catalogs answer with the same bytes and headers as before; no page or write accepts the token.
- [ ] **AC5**: No answer is lost in the change.
  - _Verify (browser):_ answers given offline on the old page are sent after the upgrade and signing in, and an old saved link ends on the page it named.
- [ ] **AC6**: The usual attacks fail.
  - _Verify (api):_ a write from another site, a guessed password beyond the limit, a session after signing out and an open redirect after signing in are all refused. The cookie's flags are shown.
- [ ] **AC7**: An existing instance upgrades by the guide.
  - _Verify (cli):_ from the image before this ticket, with data, `update.sh` and the guide's steps end with a working sign-in, and the addon answers throughout.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
