---
id: T141
title: "Trakt in one tap: sign in at Trakt and come back"
type: feat
milestone: M6
epic: E10
depends_on: [T131]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §8.3", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T141: Trakt in one tap: sign in at Trakt and come back

## Context

A viewer connects Trakt by reading a code and typing it at Trakt (T131). Before that, somebody has to register an application at Trakt and put its id into a file on the server. The first is clumsy on the phone that shows the code. The second looks as if every person needed a key, though it is done once for an instance.

This ticket makes connecting one tap: _Connect Trakt_, _Approve_ at Trakt, back in the app. It moves the application's id from the server's file into _Settings_, and settles whether stralgo can ship one so that nobody registers anything.

**What Trakt's documentation says** (read 31 December 2026; [create an app](https://developer.trakt.tv/docs/create-an-app), [PKCE](https://developer.trakt.tv/docs/pkce), [sign-in](https://developer.trakt.tv/docs/authentication-oauth), [policy](https://developer.trakt.tv/docs/api-use-policy)):

- Sign-in by redirect with PKCE needs the client id alone, and no secret.
- A _Development_ application takes its owner and up to 16 people invited, and any redirect address.
- A _Production_ application takes anybody, is free, and is checked automatically. Its redirect addresses are `https` and must match exactly.
- The policy allows a self-hosted tool. It does not say whether many installations may share one id, and it forbids "giving other services access to Trakt through your app's credentials".

Two things follow. Each instance has an address of its own, so a shared id could not use the redirect, only the code. And sharing needs Trakt's word first.

## Scope

**In**

- Sign-in by redirect with PKCE, where the instance has its own application.
- The code of T131, kept for where the redirect cannot work.
- The client id on _Settings_, for the admin.
- `docs/SPEC.md` §8.3, §10.5, §10.8, §11; `CLAUDE.md` if the exception's wording changes; `deploy/README.md`.

**Out**

- Shipping a shared id in the code. It is a follow-up of a few lines if Trakt agrees (_Human steps_, 2).
- Writing to Trakt, or anything about what is read from it.

## How it is built

1. **Check the documentation first**, and write into the report what it says of the authorize address, the parameters, the exchange, and whether a renewal without a secret needs anything more.
2. **The redirect.** _Connect Trakt_ asks the server, which makes `state` and the PKCE verifier (S256), keeps them in memory with the session and the viewer as `Attempt` does today, and answers Trakt's address. The browser goes there in the same window.
3. **Coming back.** One fixed page address, with no viewer in it, since Trakt compares it exactly. The page reads `code` and `state`, takes them out of the address bar and posts them, so that the write is a post from this server's own page as every other is (§8.3). The server accepts them once, from the session that began, for the viewer it began for, within ten minutes. Then all is as in T131: read the name, store the source and tokens in one write, ask for `outside`.
   - A refusal at Trakt, a wrong or used `state`, and a restart in between each end with one sentence and _Try again_.
   - The redirect address is built from the origin of the request that began, never from a parameter of the address.
   - Neither the code, the state nor the verifier is in a log, a table or an error.
4. **The installed app.** On an iPhone the way to Trakt and back may leave the installed app and lose the session. Try it. If it does, the page offers the code there instead.
5. **The client id on _Settings_**: a section _Trakt_ with the steps in plain words, the redirect address of this instance ready to copy, and one field. It is stored in `household_settings` and wins over `TRAKT_CLIENT_ID`, as other settings do over the file (§10.8). The id is public by Trakt's design. The secret stays in the environment and is not asked for.
   - A changed id signs every connected account out at Trakt's next renewal: say so before saving, where accounts are connected.
6. **The words.** Without an id, the page of _Other services_ tells the admin "Set up once for the household, on Settings", with a link, and tells a member to ask the admin. Neither reads as if a person needed a key.

## Human steps

1. Register one application at Trakt for the instance (`deploy/README.md`, _Connecting Trakt_), with the redirect address that _Settings_ shows. Paste its client id there. Then connect one real account.
2. Optional: ask Trakt whether an open-source, self-hosted application may ship one client id for all its installations, which would sign in by the code. Record the answer in SPEC §11.

## Acceptance criteria

- [ ] **AC1**: Connecting is a tap and an approval.
  - _Verify (browser):_ against a stand-in for Trakt: _Connect_, _Approve_, back on _Other services_ with the account in the list, and `outside` asked for. No code is typed.
- [ ] **AC2**: Nobody else can finish it.
  - _Verify (api):_ another session, another viewer, a second use, a wrong `state` and one ten minutes old are each refused and store nothing, while the right one succeeds.
- [ ] **AC3**: The admin sets it up without the server.
  - _Verify (browser, db):_ an id saved on _Settings_ works at once with no restart and wins over the environment. One of a wrong shape is refused at its field.
- [ ] **AC4**: The code still works, and accounts connected before stay connected.
  - _Verify (api, unit):_ T131's tests pass, and a stored connection renews.
- [ ] **AC5**: Nothing secret is written down.
  - _Verify (unit, cli):_ after a sign-in that succeeded and one that failed, no log, table or reply holds a code, a verifier or a token in the clear.
- [ ] **AC6**: It works at Trakt.
  - _Verify (human):_ step 1, on a phone's browser and in the installed app. Handed back.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
