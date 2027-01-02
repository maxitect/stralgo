---
id: T165
title: "Bring in what was watched on Jellyfin"
type: feat
milestone: M8
epic: E12
depends_on: [T164]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §4.5", "SPEC §4.7", "SPEC §10.5", "SPEC §11"]
skills: [zod4]
---

# T165: Bring in what was watched on Jellyfin

## Context

Jellyfin is the first service beside Stremio (D94). It was tried on 2 January 2027 (`docs/research/other-platforms.md` §4.1): it knows what each member finished and liked, and when, and lets a viewer connect with a code and without a password. This ticket brings that in as a source of one viewer, as Trakt is.

**Here the work on Jellyfin stops for a look.** Ranking what a server holds, and showing a list on it, get no ticket until the maintainer has seen whether anybody uses this.

## Scope

**In**

- Connecting a viewer's Jellyfin with Quick Connect, and taking it away.
- Finished films and series, and likes, read daily as a source (SPEC §4.7).

**Out**

- An admin's key and any password.
- What was left half way. `outside_plays` has no place for it, and the research says why that can wait (section 6.7).
- Writing anything to Jellyfin, the webhook plugin, and what the server holds.

## How it is built

1. Look at the present API and the version people run (12.4 was tried). Say which versions are supported.
2. **Every request names the viewer's own member.** Without that the server folds films into collections and leaves some out, and a member who is an administrator could read everybody. The page says what the token opens.
3. The token is stored encrypted under a derived key of its own, as Trakt's is, and is in no page, reply, log or error.
4. **Which addresses may be called** needs a rule of its own. A media server often stands in the container network that `home-network` refuses for a TV. An admin of an invited household must not make the server call things inside the host's network: say who may enter an address, and prove what is refused, redirects among it.
5. Matching by IMDb id, then TMDB's, then the name, as the `outside` job does.
6. Jellyfin keeps the last state and no history: a title watched again shows as a higher count with one date.
7. A household that watches one title in Stremio and in Jellyfin counts it once.

## Human steps

1. If somebody with a Jellyfin server can be found, let them connect it and say what was wrong.

## Acceptance criteria

- [ ] **AC1**: Two members' watches and likes reach the right viewers.
  - _Verify (cli):_ a Jellyfin in a container with invented members and made-up files, by Quick Connect, with one viewer and with two.
- [ ] **AC2**: Nothing of another member is read.
  - _Verify (cli, unit):_ with a member who is an administrator; the requests made are in the report.
- [ ] **AC3**: An address that must not be called is not.
  - _Verify (unit)._
- [ ] **AC4**: Twice is once, a server that is off leaves what was there and says so, and a token taken back asks to connect again.
  - _Verify (unit, db)._
- [ ] **AC5**: The documents say how, and that playlists and rows on the server do not exist yet.
  - _Verify (code)._
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
