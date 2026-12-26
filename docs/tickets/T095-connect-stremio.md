---
id: T095
title: "Connect Stremio in the app, with a code"
type: feat
milestone: M6
epic: E10
depends_on: [T064, T066]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §1.3", "SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §11"]
skills: [zod4]
---

# T095: Connect Stremio in the app, with a code

## Context

`sync` reads the library with `STREMIO_AUTH_KEY`, which somebody has to fetch with a password and write into a file on the server, again each time a sign-out ends it. Stremio's TV apps sign in with a code that is approved on another device. The maintainer wants stralgo to do the same, and the other keys to stay on the server (26 December 2026).

## Scope

**In**

- The admin connects Stremio in the app: a code, a link and a QR code to open, then "Connected" once it is approved there. _Reconnect_ and _Disconnect_ in the same place.
- The guided setup has it as a step.
- The key is stored encrypted in the database, and used by everything that calls Stremio. `STREMIO_AUTH_KEY` goes on working where nothing was connected in the app.
- `docs/SPEC.md`: the sections above, and a decision row in §11. `CLAUDE.md`, whose rule says that secrets come from the environment: this one is the exception. `deploy/README.md`.

**Out**

- Every other key (TMDB, Gemini, Claude, TypeSafe), the addon's token and `AUTH_SECRET`, which stay in the environment. A form for the Stremio password. More than one Stremio account.

## Notes

- `stremio-core` does it with two requests to `https://link.stremio.com/api/v2/`: `create?type=Create` gives `code`, `link` and `qrcode`, and `read?type=Read&code=…` gives the `authKey` once approved. The first answered on 26 December 2026. The second has not been tried on an approved code, and neither is documented for others. Build it from the source of `stremio-core`; the key in the environment stays as the way back.
- **The key opens the whole Stremio account**, the addresses of its other addons included. It goes to no page, reply, log or error, and the code goes to no log. The page gets the link, and the server alone asks for the key.
- Encrypt with a key derived from `AUTH_SECRET`, so that a backup alone does not hold a usable one. After a restore under another `AUTH_SECRET`, or a new one, the app says "connect again" and nothing fails otherwise.
- Connecting, reconnecting and disconnecting ask for the admin's password again, as the download of T092 does. Someone who approves their own account on this instance would otherwise replace the household's history.
- Test the key by reading the library before it is stored. **Another account than before** would mix two histories: say so and ask. `sync` already refuses a library of less than half the size.
- _Disconnect_ forgets the key here. Whether it can also end the session at Stremio, and whether that ends others, is to be found out first.
- The content security policy allows no image from Stremio. Draw the QR code here, or take what the reply holds only if it needs no other host.
- "A request handler never calls Stremio" is a rule of `CLAUDE.md`. Use a requested job, as the lookup at TMDB does, or name the exception in the spec.

## After the deploy

Nothing here holds up the build or the merge.

1. The real account is connected with the code on a phone, `sync` reads the library, and Stremio still works on each device.
2. After that, `STREMIO_AUTH_KEY` can leave the server's `.env`.

## Acceptance criteria

- [ ] **AC1**: It connects without a password or the server.
  - _Verify (unit):_ against a stand-in, a code that is approved, refused, left to end, and one asked for twice.
- [ ] **AC2**: The key stays secret.
  - _Verify (api):_ no reply holds it, and a member, an expired session and a wrong password are refused. _Verify (db):_ the stored value is not the key, and cannot be read under another `AUTH_SECRET`. _Verify (unit):_ no log or error holds the key or the code.
- [ ] **AC3**: Nobody has to change.
  - _Verify (unit):_ with `STREMIO_AUTH_KEY` alone, `sync` works as today, and a connection made in the app goes before it.
- [ ] **AC4**: Another account is not taken by mistake.
  - _Verify (unit):_ the page says so and stores nothing until it is confirmed.
- [ ] **AC5**: An ended key is easy to mend.
  - _Verify (browser):_ with a key that Stremio refuses, the app says so and _Reconnect_ is one tap away, at 390×844.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
