---
id: T145
title: "Invite a household, and let it run itself"
type: feat
milestone: M7
epic: E11
depends_on: [T144]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §8.3", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T145: Invite a household, and let it run itself

## Context

With T144 a second household works, made by a command. This ticket lets the operator invite one, and lets its admin do the rest: connect Stremio, invite the other person, name the rows, and leave.

The model is SPEC §8.3 (_Households_), §10.5 and D83, and its reasons are in `docs/research/households.md`. T142 corrected this ticket to match them.

## Scope

**In**

- _Households_, for the operator: invite, list, limits, remove. `job household invite` for the first invitation.
- `deploy/README.md`: a section on several households, and its opening sentence, which still says that an instance serves one.
- The setup of an invited household (`/start`).
- What each role may see and do, in `src/auth/access.ts`.
- Export and removal of a household's data.

**Out**

- Open registration, email, payment, a public page.
- One person in two households.

## How it is built

1. **The invite** is as one for a viewer is today: a link once, 7 days, the code after `#`, its hash alone stored. Whoever opens it makes the admin's account of a new household. The first is made by `job household invite` on the server, which prints the link; after that the page makes them.
2. **Before anything is connected**, the page says in plain words what is held (the watch history, the answers, a key to the Stremio account), who can read it (whoever runs the server), what goes to which service, and how to leave. A draft is in research §5: check each line of it against what is built.
3. **The setup** asks for the viewers and the time zone. The language and the region are the instance's: it shows them, and says that the release dates are for that region. Then it is the setup there is, with the addon's address shown once. The AI features are off, and say what limit the operator set.
   - Adding, renaming and taking away a viewer is therefore possible in the app, for a household that did not come from the file. The file goes on to name those of the first (§10.8).
4. **The roles.** The admin of a household has every page of theirs. The operator is the admin of the first household, with no role of its own, and has besides: the language and regions, the categories, the jobs of the instance, backups, the keys' state, and of each household its name, limit, costs, and its jobs by name, outcome and time. No route gives the operator a title, an answer, a viewer's name, a job's counts or an error's text of another household, "answer for" included. An invited admin gets none of the operator's part of _Settings_, _AI features_ and _Is it working?_.
   - `src/auth/access.ts` gets the new rule, and each route a line in its test.
   - User names are unique across the instance: signing in tells nothing, as today. Taking a name that exists is refused with the same words whoever has it, which cannot hide that it exists.
5. **The download of a backup** holds every household. It is the operator's, and the page says so.
6. **Leaving.** The admin of a household can export its data as files, and remove the household after typing its name and the password. That deletes everything that is the household's and its keys; titles stay in the catalogue. The append-only guards need one way for this and for nothing else: they let a row go only while its household is marked as leaving, in the transaction that removes it. The first household cannot be removed. Backups made before still hold it, until the last of the 8 weekly ones is replaced, and the page says so.
   - Answers waiting on a phone are stored with the household as well as the viewer's slug, since two households may both have an `alex`.
7. **With one household** and no open invitation, none of this is on any page, for the operator either. The link _Households_ under _More_ comes with the first invitation.

## Human steps

After the deploy, which the maintainer approves:

1. Make the first invitation with `job household invite`, set the limit in dollars, and hand over the link.
2. Its admin goes through the setup on their own phone, connects Stremio and installs the addon. The maintainer notes where they got stuck.
3. After two weeks, ask both people whether the rows are worth having. This is what the trial is for.

## Acceptance criteria

- [ ] **AC1**: From a link to filled rows with no command.
  - _Verify (browser):_ invite, account, viewers, Stremio (a stand-in), first jobs, addon address, at 390×844.
- [ ] **AC2**: Nobody sees into another household.
  - _Verify (unit):_ for every route of `access.ts`: a member, an admin and the operator of one household ask for a viewer, a title's card, a run, a job and a TV of the other, and get nothing that tells it exists.
- [ ] **AC3**: Leaving leaves nothing.
  - _Verify (db):_ after removal no table holds a row of the household, and every count of the other is as before. The guards still refuse any other delete.
- [ ] **AC4**: One household alone sees no change.
  - _Verify (browser):_ the pages of a member and an admin are as before, with no word about households. After `job household invite` the admin has the link.
- [ ] **AC5**: The export is whole.
  - _Verify (api):_ it holds the answers, tastes, watches and settings of the household, and nothing of the other.
- [ ] **AC6**: It works for real people.
  - _Verify (human):_ steps 1 and 2. Handed back.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
