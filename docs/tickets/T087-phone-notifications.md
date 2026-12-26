---
id: T087
title: "A phone notification after you watch something"
type: feat
milestone: M6
epic: E10
depends_on: [T085, T086, T088]
serial: []
migrations: true
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §10.3", "SPEC §10.4", "SPEC §10.5", "SPEC §11"]
skills: [zod4]
---

# T087: A phone notification after you watch something

## Context

The questions of T086 wait until somebody opens the app. The maintainer wants to be told (26 December 2026): the next morning, or right after for those who choose it.

## Scope

**In**

- Web Push: a service worker, a subscription for each device, and a job that sends.
- **Off until a person switches it on** for their own device, by a button in the notification centre. The same place switches it off.
- **One a day at most** for each person, for everything new and unanswered. Nothing new, nothing sent.
- **When**, chosen by each person: _the next morning_, after the daily `sync` and at a time that `config.json` can change, which is the default; or _right after we finish_, when a player event told of it (T088). What no event told, as from a TV app that sends none, comes the next morning for both.
- **Private wording**: "How was last night's film?" and never a title, a name or who watched. A tap opens the notification centre.
- A subscription that the push service says is gone is deleted. A failed send is recorded in `job_runs` and reaches no other job.
- `docs/SPEC.md`: the sections above, and a decision row in §11. The deployment guide: the keys.

**Out**

- Reading the player events (T088), titles in the text, and quiet hours.

## Notes

- By [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), an iPhone (16.4 or later) offers this only to a web app on the home screen, and permission can be asked only in answer to a tap. In the browser there, the button explains how to install (T085).
- [Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) takes the permission away from a site whose push shows no notification, so every push shows one.
- The message passes through the push service of the phone's maker. Its content is encrypted, but that service sees the device and the time. Say so in the spec.
- The private key comes from the environment through `src/env.ts`, and is never logged. Without keys, the button is not shown. `deploy/update.sh` makes the pair where there is none, as it does for `AUTH_SECRET`.
- The address of a subscription comes from the browser and the server posts to it. Take only the `https` addresses of known push services, so that it cannot be used to reach the household's network.
- The service worker keeps no pages and no answers. Its policy (`worker-src`) and its public path go through `src/api/shell.ts` and `src/auth/access.ts`.
- A film still in progress at the time of `sync` is not asked about until it is finished or left.
- Signing out on a device ends its subscription.

## After the deploy

Nothing here holds up the build or the merge.

1. Each person switches it on in the installed app. The morning after a film a notification comes, and a tap opens the question.

## Acceptance criteria

- [ ] **AC1**: It arrives.
  - _Verify (browser):_ in Chrome, a real subscription gets a push from the job, and a tap opens the notification centre.
- [ ] **AC2**: It does not nag.
  - _Verify (unit):_ three titles found by the morning run make one notification, a second run the same day sends none, and nothing is sent for what was answered already.
- [ ] **AC3**: It comes when it was asked for.
  - _Verify (unit):_ with _right after_, a finished film with an event is told of within minutes, and one without an event the next morning. What was told of in the evening is not told of again. With _the next morning_, nothing comes in the evening.
- [ ] **AC4**: It gives nothing away.
  - _Verify (unit):_ the text holds no title and no viewer. _Verify (api):_ no one can switch on, read or remove another's device.
- [ ] **AC5**: Off means off.
  - _Verify (unit):_ no subscription or no key, no call; and an address that is not a known push service is refused.
- [ ] **AC6**: Failure is harmless.
  - _Verify (unit):_ a gone subscription is deleted, and with the push service down the other jobs run and the rows are served.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
