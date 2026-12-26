---
id: T085
title: "stralgo installs on a phone like an app"
type: feat
milestone: M6
epic: E10
depends_on: [T063]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.1"]
skills: []
---

# T085: stralgo installs on a phone like an app

## Context

The pages open in a browser tab only. The maintainer wants an app on the home screen (26 December 2026), and an iPhone allows web notifications (T087) only to a web app that was added there.

## Scope

**In**

- A web app manifest that opens in its own window (`standalone`), with the name from `config.json`, colours for light and dark, and icons, a maskable one and an Apple touch icon among them.
- The content security policy and `src/auth/access.ts` let the manifest and the icons through, and nothing else.
- How to install it, on _More_: the steps for an iPhone and for Android, not shown in the installed app.
- Every page works with no browser bar: a way back from each page under _More_, and room for the notch and the home indicator.
- `docs/SPEC.md`: the sections above.

**Out**

- A service worker and notifications (T087), and pages that open without a connection.

## Notes

- Draw two or three icons, choose one that reads at the smallest size, and put the others in the report.
- The policy starts from `default-src 'none'`, so a manifest is refused today.
- A browser fetches the manifest without the session, so it is public: the name of the app and nothing about the household or its viewers.
- An app on an iPhone's home screen may not share the browser's session, so expect one more sign-in. Check that the session then lasts as it does in the browser.
- Browsers ask for HTTPS, which SPEC §10.6 already requires of a deployment. `localhost` counts as safe.

## After the deploy

Nothing here holds up the build or the merge.

1. Installed on each phone, it opens in its own window and every tab works.

## Acceptance criteria

- [ ] **AC1**: It can be installed.
  - _Verify (browser):_ Chrome reports no fault in the manifest and offers to install.
- [ ] **AC2**: Nothing private is public.
  - _Verify (api):_ the manifest without a session holds no viewer, and every other rule answers as before.
- [ ] **AC3**: Nobody gets stuck.
  - _Verify (browser):_ in `standalone`, every page is reached and left by what is on the screen, at 390×844 and 375×667.
- [ ] **AC4**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
