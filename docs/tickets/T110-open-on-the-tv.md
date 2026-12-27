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
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T110: Open a title on the TV

## Context

T109 puts a title in a row, and somebody still has to find it there with the remote. The maintainer wants a tap on the phone to open the title in Stremio on the TV (28 December 2026). An instance that runs in the household's own network can reach the TV itself.

## Scope

**In**

- **A TV is paired once**, by the admin, on _Settings_: its address in the home network, then a _yes_ with the remote when the TV asks. Its name is chosen there. More than one TV can be paired.
- **_Open on the TV_** in the part _Watch_ of a title's page, where a TV is paired: it wakes the TV if that can be done, and opens the title's page in Stremio. It starts nothing: which stream to play is chosen on the TV.
- It says whether the TV took it, or that it cannot be reached.
- **LG TVs with webOS**, with no developer mode.
- **Where the title itself cannot be opened, Stremio is opened and the title is put first in the row of T109**, and the page says that this is what happened.
- The page to pair a TV has a button to try it, which says step by step what worked, so that the maintainer can test it later and report back.
- `docs/SPEC.md`: the sections above, and a decision row in §11. `deploy/README.md`: what the network must allow, and that it does not work for an instance outside the home.

**Out**

- Android TV, Google TV, Fire TV, Samsung and other makes, starting playback, a remote control in the app, and finding TVs by themselves.

## Notes

- **The maintainer's TV is an LG G2, which runs webOS** (28 December 2026). They were not at home, and nothing can be tried on a real TV while building. So build against a stand-in, merge, and leave the trial to the maintainer: `requires_human` is off on purpose.
- **What is not known, and may well fail: whether Stremio's app opens a given title.** No public source of its app for webOS was found, nor its app id, nor a word on launch parameters. Read the id from the TV's own list of apps once it is paired. Send the title as `contentId` and as `params`, and expect that only the app opens.
- **The protocol:** a WebSocket on port 3001 with TLS, or 3000 on older firmware. The TV asks once whether to allow it and gives a key. `ssap://system.launcher/launch` takes an app id with `contentId`. _LG Connect Apps_ must be on in the TV's network settings, and waking it needs _Turn on via Wi-Fi_ or a cable. `lgtv2` (MIT) is a library for Node: read its source and its age. The TV's certificate is its own, so pin what it showed when it was paired.
- **If it turns out that Stremio runs on an Android box beside the TV**, that is another ticket. What was found for it: `androidtvremote2` (Python, Apache-2.0) is the reference for Google's protocol, `androidtv-remote` (MIT) one for Node, and `stremio:///` opens the app there.
- **The key of the pairing opens the TV to whoever has it.** Store it as the Stremio key is stored (T095), and never log it.
- **The address is typed by a person and called by the server.** Only the admin sets it, only addresses of private networks are taken, and only the ports named above are called. No reply says more than "reached" or "not reached", so that the page is no tool for looking around the network.
- The containers must reach the home network. Say in the guide how to check it, with no particulars of any household's network.
- A request handler that calls something else than the database is an exception to `CLAUDE.md`, as T095 made one: name it. With a time limit of a few seconds.
- Every member may open a title on the TV. Whether that needs a limit for each account is to be decided: somebody may be watching something else.

## After the deploy

Nothing here holds up the build or the merge.

1. At home, the maintainer pairs the TV and uses the button to try it.
2. A film and a series are opened from the phone: with the TV on, with another app open, and asleep. What does not work is written into `.private/checks-after-deploy.md` and becomes a ticket.

## Acceptance criteria

- [ ] **AC1**: It opens the title.
  - _Verify (unit):_ against a stand-in for the TV, built from the sources named above, the messages for a film and a series are right, and a TV that opens only the app gives the row instead. What a real TV does stays under "Not verified".
- [ ] **AC2**: Pairing works and lasts.
  - _Verify (unit):_ against a stand-in for the TV: a yes, a no, no answer in time, a TV that has forgotten the pairing, and a restart of the server.
- [ ] **AC3**: It reaches nothing else.
  - _Verify (unit):_ public addresses, names, other ports and the server's own addresses are refused. _Verify (api):_ a member cannot pair or change a TV.
- [ ] **AC4**: Failure is harmless.
  - _Verify (unit):_ a TV that is off or silent gives an answer within the time limit, and the rows are served meanwhile.
- [ ] **AC5**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
