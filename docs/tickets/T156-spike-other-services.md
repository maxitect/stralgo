---
id: T156
title: "Spike S7: stralgo with Plex, Jellyfin, Kobo and others, not Stremio alone"
type: docs
milestone: M8
epic: E12
depends_on: [T155]
serial: []
migrations: false
own_db: false
requires_human: true
spec: ["SPEC §1.6", "SPEC §2.1", "SPEC §2.2", "SPEC §4.4", "SPEC §4.7", "SPEC §8.1", "SPEC §10.5", "SPEC §10.9", "SPEC §11"]
skills: []
---

# T156: Spike S7: stralgo with Plex, Jellyfin, Kobo and others, not Stremio alone

## Context

The maintainer asked on 2 January 2027 whether stralgo could serve other services than Stremio: Plex, Kobo, or whatever else people use. Today Stremio is both where the history comes from and where the rows appear. Trakt, Netflix's file and Letterboxd already bring history in (T130 to T133), and nothing but Stremio takes recommendations out.

This spike finds which services could do either, and whether the code is ready for it. It builds nothing that is served. It comes after T155, which decides whether there is anything but films and series to recommend: if that says no, the reading and listening services are left out here.

## Scope

**In**

- `docs/research/other-platforms.md`: the services, what each allows, and a recommendation in order.
- One throwaway trial of the most promising service.
- An account of what in the code assumes Stremio.
- If the maintainer says yes: a decision in SPEC §11, a change of §2, and draft tickets.

**Out**

- A connector that is merged, and any abstraction over services. The repository makes none before a second implementation exists (`CLAUDE.md`).
- History from streaming services, which `docs/research/outside-services.md` has covered: link to it and do not repeat it.
- Taking Stremio away, or changing anything for a household that uses it.

## What to find out

1. **Who is worth asking about.** At least: Plex, Jellyfin, Emby and Kodi for watching; Kobo, Calibre-Web, Kavita or Komga, and Audiobookshelf for reading and listening. Add what people who run their own server use today, with a source for the claim, and leave out what nobody asked for.
2. **For each, two questions kept apart.**
   - _In_: can it tell what was watched or read, by whom, how far and when? By pull or by a message of its own? Does it tell the members of a household apart? Stremio does not, and a service that does would make attribution (SPEC §4.5) simpler.
   - _Out_: can a list of ours appear where people choose: on the home screen, as a collection, a playlist, a shelf or a watchlist? On every device or on some? Of titles that the library does not hold, too?
3. **How it is reached and what that costs**: a documented API or a guessed one, a plugin to install, a paid plan, a sign-in, its terms, and what it holds of a person. Look each up in its current documentation, and mark what was not confirmed. A way that needs a member's password, or that reads pages as the member, is ruled out.
4. **The question of the library.** Stremio can play nearly anything, so the engine recommends from the whole catalogue. A server such as Plex or Jellyfin holds what the household put there. Say what a row is then: from the library alone, or also what is worth adding.
5. **What the code assumes.** Go through `src/` and the schema for what is Stremio's: sync, library states, write-back, the manifest and the row limits, setup, TVs, the household's one connection. List each as _only Stremio's_, _already general_ or _would change_, with the smallest change that lets a household run with another service, and with none.
6. **A trial** of the service with the best answer to both halves of question 2, in a container on the development machine with invented users and a few public-domain or made-up files: read a watch, and make one list appear. Under `.private/` or as a throwaway script that is not merged.

## Notes

- SPEC §1.6 and `docs/research/outside-services.md` show the form of such findings: what was read, in which version and on which day.
- A service with a good way in and none out may be no more than a source like Trakt, which the code already has a place for. Say so where it is the case.
- Kobo is a shop and a reader. Whether it offers any public way in or out is the first thing to check, before anything is planned on it.
- Nothing about the services on the production host goes into the document.

## Human steps

1. Name the services that the household, or people who would run stralgo, really use.
2. Read the recommendation, and say which service comes first, if any.

## Acceptance criteria

- [ ] **AC1**: Each service has a verdict.
  - _Verify (code):_ a table with _in_, _out_, tells people apart, API and terms, cost, devices and verdict. Each claim has a link and the day it was read, or the words "not confirmed".
- [ ] **AC2**: The best one was tried.
  - _Verify (cli):_ the report shows a watch of an invented user as it was read, and a list of ours as the service returns it, with the versions used. If it did not work, the document says where it stopped.
- [ ] **AC3**: What a second service changes is known.
  - _Verify (code):_ every module under `src/sources/`, `src/jobs/` and `src/addon/` and every table that is Stremio's is on the list of question 5, with an estimate in tickets.
- [ ] **AC4**: The maintainer has decided.
  - _Verify (human):_ which service, or none. SPEC §11 records it with the reason, and after a yes draft tickets exist. Handed back.
- [ ] **AC5**: Nothing served has changed.
  - _Verify (cli):_ the pull request touches `docs/` alone, and `gates.sh` prints `GATES PASS`.
