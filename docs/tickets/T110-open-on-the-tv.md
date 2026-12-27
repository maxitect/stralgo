---
id: T110
title: "Open a title on the TV"
type: feat
milestone: M6
epic: E10
depends_on: [T109]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T110: Open a title on the TV

## Context

T109 puts a title in a row, and somebody still has to find it there with the remote. The maintainer wants a tap on the phone to open the title in Stremio on the TV (28 December 2026). An instance that runs in the household's own network can reach the TV itself.

## Scope

**In**

- **A TV is paired once**, by the admin, on _Settings_: its address in the home network, then the code that the TV shows. Its name is chosen there. More than one TV can be paired.
- **_Open on the TV_** on a title's card, where a TV is paired: it wakes the TV if that can be done, and opens the title's page in Stremio. It starts nothing: which stream to play is chosen on the TV.
- It says whether the TV took it, or that it cannot be reached.
- Android TV and Google TV, by the protocol of Google's own remote control, which needs no developer mode.
- `docs/SPEC.md`: the sections above, and a decision row in §11. `deploy/README.md`: what the network must allow, and that it does not work for an instance outside the home.

**Out**

- Other makes of TV, starting playback, a remote control in the app, and finding TVs by themselves.

## Notes

- **First a trial, before anything is built**: does `stremio:///detail/movie/<id>/<id>`, sent as an app link, open the title in the Stremio app for the TV? A guide of the Home Assistant community lists `stremio:///` for opening the app and says nothing of a title. If it opens the app alone, say so and stop: the row of T109 is then the way.
- The protocol: pairing on port 6467, commands on 6466, over TLS with a certificate that the server makes and the TV remembers. `androidtvremote2` (Python, Apache-2.0) is the reference. For Node there is `androidtv-remote` (MIT, a small project): read its source and its age, and weigh it against writing the few messages that are needed.
- It does not work on Fire TV, which lacks the service.
- **The private key of the pairing opens the TV to whoever has it.** Store it as the Stremio key is stored (T095), and never log it.
- **The address is typed by a person and called by the server.** Only the admin sets it, only addresses of private networks are taken, and only those two ports are called. No reply says more than "reached" or "not reached", so that the page is no tool for looking around the network.
- The containers must reach the home network. Say in the guide how to check it, with no particulars of any household's network.
- A request handler that calls something else than the database is an exception to `CLAUDE.md`, as T095 made one: name it. With a time limit of a few seconds.
- Every member may open a title on the TV. Whether that needs a limit for each account is to be decided: somebody may be watching something else.
- The orchestrator asks the maintainer which TV they have before this starts.

## Human steps

1. Say the make and model of the TV or of the box that Stremio runs on.
2. Pair it once with the code, and try a film and a series.

## Acceptance criteria

- [ ] **AC1**: It opens the title.
  - _Verify (human):_ on the maintainer's TV, a film and a series open from the phone, with the TV on, with another app open, and asleep.
- [ ] **AC2**: Pairing works and lasts.
  - _Verify (unit):_ against a stand-in for the TV: the right code, a wrong one, none in time, a TV that has forgotten the pairing, and a restart of the server.
- [ ] **AC3**: It reaches nothing else.
  - _Verify (unit):_ public addresses, names, other ports and the server's own addresses are refused. _Verify (api):_ a member cannot pair or change a TV.
- [ ] **AC4**: Failure is harmless.
  - _Verify (unit):_ a TV that is off or silent gives an answer within the time limit, and the rows are served meanwhile.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
