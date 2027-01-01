---
id: T145
title: "Invite a household, and let it run itself"
type: feat
milestone: M7
epic: E11
depends_on: [T149]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §8.3", "SPEC §10.5", "SPEC §10.8", "SPEC §11"]
skills: [zod4]
---

# T145: Invite a household, and let it run itself

## Context

With T144 a second household works, made by a command, and with T149 a system admin runs the instance. This ticket lets the system admin invite a household, and lets its admin do the rest: connect Stremio, invite the other person, name the rows, and leave.

The model is SPEC §8.3 (_Households_), §10.5 and D83, and its reasons are in `docs/research/households.md`. T142 corrected this ticket to match them.

## Scope

**In**

- On the system admin's _Households_ (T149): invite, take an invitation back, remove a household.
- `deploy/README.md`: a section on several households, and its opening sentence, which still says that an instance serves one.
- The setup of an invited household (`/start`).
- The question whether the household shares its results (SPEC §9.8), before anything is connected. The switch in _Settings_ is there since T149.
- Export and removal of a household's data.

**Out**

- Open registration, email, payment, a public page.
- One person in two households.
- The system admin's account and the rest of its pages: T149.

## How it is built

1. **The invite** is as one for a viewer is today: a link once, 7 days, the code after `#`, its hash alone stored. Whoever opens it makes the admin's account of a new household. The system admin makes the link at `/system`, and sets the household's limit with it.
2. **Before anything is connected**, the page says in plain words what is held (the watch history, the answers, a key to the Stremio account), who can read it (whoever runs the server), what goes to which service, what the system admin is shown, and how to leave. It asks whether the results of tests may go to the system admin, with _yes_ set, and says what one holds. The same page is shown to everybody whom the household's admin invites, and any member can turn the sharing off later. A draft is in research §5: check each line of it against what is built.
3. **The setup** asks for the viewers and the time zone. The language and the region are the instance's: it shows them, and says that the release dates are for that region. Then it is the setup there is, with the addon's address shown once. The AI features are off, and say what limit was set.
   - Adding, renaming and taking away a viewer is therefore possible in the app, for a household that did not come from the file. The file goes on to name those of the first (§10.8).
4. **The roles** are those of T149. An invited household's admin has every page of theirs, and nothing of the instance: the parts that are the system admin's say that they are set for the whole server.
   - User names are unique across the instance: signing in tells nothing, as today. Taking a name that exists is refused with the same words whoever has it, which cannot hide that it exists.
5. **The download of a backup** holds every household. It is the system admin's, and the page says so.
6. **Leaving.** The admin of a household can export its data as files, and remove the household after typing its name and the password. The system admin can remove one in the same way, after a word to its people, and sees nothing of what goes. That deletes everything that is the household's, its keys and its results; titles stay in the catalogue. The append-only guards need one way for this and for nothing else: they let a row go only while its household is marked as leaving, in the transaction that removes it. The first household cannot be removed. Backups made before still hold it, until the last of the 8 weekly ones is replaced, and the page says so.
   - Answers waiting on a phone are stored with the household as well as the viewer's slug, since two households may both have an `alex`.
7. **With one household** and no system admin, none of this is on any page.

## Human steps

After the deploy, which the maintainer approves:

1. As the system admin (made after T149), invite the household, set its limit in dollars, and hand over the link.
2. Its admin goes through the setup on their own phone, connects Stremio and installs the addon. The maintainer notes where they got stuck.
3. After two weeks, ask both people whether the rows are worth having. This is what the trial is for.

## Acceptance criteria

- [ ] **AC1**: From a link to filled rows with no command.
  - _Verify (browser):_ invite, account, viewers, Stremio (a stand-in), first jobs, addon address, at 390×844.
- [ ] **AC2**: Nobody sees into another household.
  - _Verify (unit):_ for every route of `access.ts`: a member and an admin of one household, and the system admin, ask for a viewer, a title's card, a run, a job and a TV of the other, and get nothing that tells it exists.
- [ ] **AC3**: Leaving leaves nothing.
  - _Verify (db):_ after removal no table holds a row of the household, and every count of the other is as before. The guards still refuse any other delete.
- [ ] **AC4**: One household alone sees no change.
  - _Verify (browser):_ the pages of a member and an admin are as before, with no word about households.
- [ ] **AC5**: The export is whole.
  - _Verify (api):_ it holds the answers, tastes, watches and settings of the household, and nothing of the other.
- [ ] **AC8**: A no to sharing is a no.
  - _Verify (db):_ a household that said no before connecting has no row in the results after a test that ends. One that says no later has its rows deleted, a member can say it, and only the admin can say yes again.
- [ ] **AC6**: It works for real people.
  - _Verify (human):_ steps 1 and 2. Handed back.
- [ ] **AC7**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
