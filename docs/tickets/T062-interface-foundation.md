---
id: T062
title: "Interface foundation: React app, home, Rate and Tastes"
type: feat
milestone: M6
epic: E10
depends_on: [T061, T066]
serial: []
migrations: false
own_db: true
requires_human: true
spec: ["SPEC §2.2", "SPEC §8.1", "SPEC §8.3", "SPEC §10.1", "SPEC §10.2", "SPEC §10.5", "SPEC §10.6"]
skills: []
---

# T062: Interface foundation: React app, home, Rate and Tastes

## Context

The pages are HTML built by Hono, with one hand-written script. T061 settled a design. This ticket puts the new front end in place and moves the pages the household uses most.

## Scope

**In**

- A front end in `web/`: React, Vite, Tailwind and shadcn/ui, in TypeScript. The same Hono app serves its built files: one image, one container, no second server.
- A JSON API behind the session of T066, with Zod schemas shared by both sides, so that the front end derives its types from them.
- The navigation, the home page, the screens of T066 for signing in and accounts, and the Rate and Tastes pages. The other pages stay as they are and stay reachable from the navigation until T063.
- Everything the Rate and Tastes pages promise today (`SPEC §8.3`): answers kept on the phone until saved, sent in order, undo, stale answers refused, double taps dropped. Answers the old page still holds on a phone are sent by the new one.
- The spec: the non-goal "a polished web app" goes from §2.2, and the sections above follow. `CLAUDE.md`: the stack, the commands and where the front end lives. A decision row in `SPEC §11`.
- The Dockerfile, CI, `pnpm dev`, `pnpm build`, `pnpm typecheck` and `pnpm lint` cover the front end.

**Out**

- The remaining pages: T063. The guided setup: T064. Server rendering, Next.js. An API for third parties.

## Notes

- Look up current documentation for every library (Context7), and pin exact versions.
- Access follows T066: every API route checks the session and the viewer on the server. Nothing loads from another host but posters, and no session or token reaches a poster host, a log, an error report or browser storage. Keep the referrer policy.
- The addon routes and their caching do not change. The API obeys the rule that request handlers read stored results; the pure engine calls that `SPEC §8.3` allows today stay the only ones.
- Old addresses keep working: they are saved on home screens.
- Measure the image and the first load: a small server and a phone on mobile data must stay comfortable. Say both in the report.

## Human steps

1. After the deploy, use the Rate and Tastes pages on both phones and say what feels wrong.

## Acceptance criteria

- [ ] **AC1**: One container serves it all.
  - _Verify (cli):_ the image builds and serves the new pages with no added service. The report gives the image size before and after, and the compressed size of the first load.
- [ ] **AC2**: Nothing is lost on the Rate and Tastes pages.
  - _Verify (browser):_ at 390 px: answers given offline arrive once back online, in order; undo, a stale answer, a double tap and a reload in the middle behave as before; answers stored by the old page are sent.
- [ ] **AC3**: Access holds.
  - _Verify (browser):_ over a session on every page, no request to another host carries a session or the token, and browser storage holds neither. T066's table of pages, writes and roles passes against the new API.
- [ ] **AC4**: It matches the design.
  - _Verify (browser):_ screenshots beside the mock-ups, in light and dark. The automated accessibility check reports no serious fault. _Verify (human):_ the maintainer uses both pages on a phone and agrees.
- [ ] **AC5**: The addon is unchanged.
  - _Verify (api):_ the manifest and every catalog answer with the same bytes and headers as before.
- [ ] **AC6**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
