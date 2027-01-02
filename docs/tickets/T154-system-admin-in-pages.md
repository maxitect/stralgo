---
id: T154
title: "The system admin's dashboard in pages, made for a desktop, and one sign-in for everybody"
type: feat
milestone: M7
epic: E11
depends_on: [T149, T145, T151]
serial: []
migrations: false
own_db: true
requires_human: false
spec: ["SPEC §8.3", "SPEC §9.8", "SPEC §10.3", "SPEC §11"]
skills: [frontend-design:frontend-design, dataviz, zod4]
---

# T154: The system admin's dashboard in pages, made for a desktop, and one sign-in for everybody

## Context

The maintainer finds the system admin's page too confusing (2 January 2027). `/system` is one long page: what needs somebody, then households, results, jobs, backups, TMDB, keys and settings in two columns, all at the same weight, with a row of links that jump down the page. It was built in the look of the household's app, which is made for a phone.

This one is a tool for whoever runs the server, used mostly at a desk. It gets a layout of its own, and still works on a phone.

The maintainer also asked why it has a sign-in page of its own. T149 gave it one along with a cookie of its own, which lets one browser be signed in to a household and to the system at once. Only the cookie is needed for that: the server can tell from the account which one to set.

## Scope

**In**

- `/system` split into pages, with a navigation of their own.
- An overview that says in one look whether the server is well, and what to do if it is not.
- On each page a sentence on what it is for, and words that say what an action does and what follows.
- A few charts, where a picture says it sooner than a table.
- One sign-in page, `/sign-in`, for every account. `/system/sign-in` goes.
- Mock-ups first, in `docs/design/`, and a part on these pages in the guide.

**Out**

- The pages of a household, its _Status_ and _Settings_ included, which share components with this one.
- Any new right of the system admin. It sees no more of a household than SPEC §8.3 lists.
- New settings, jobs or limits.

## How it is built

1. **Mock-ups first**: each page at 1280×800 and 390×844, light and dark, with the invented households and in three states: all well, something failed, and a new server with one household. The orchestrator chooses (`INSTRUCTIONS.md` §1.8).
2. **The pages.** A proposal, which the mock-ups may better:

   | Address | Page | What it answers |
   |---|---|---|
   | `/system` | Overview | Is the server well, and what needs me? |
   | `/system/households` | Households | Who is on it, what do they cost, and who is invited? |
   | `/system/results` | What works | Which way of recommending does better, and what is offered? |
   | `/system/jobs` | Jobs | What ran, what failed, and when does it run next? |
   | `/system/backups` | Backups | Is there a recent copy, and how do I get one? |
   | `/system/settings` | Settings | Language, categories and their limits, times, and the state of the keys |

   Each is an address of its own, so that it can be reloaded, linked and gone back to. TMDB's data goes where the mock-ups find it clearest.
3. **Navigation.** In a wide window a side bar with names and icons, always there; on a phone the same entries in a menu or a row that fits. Never the household's tabs at the foot, nor a viewer's colour. A page with something that needs somebody is marked there, by more than colour.
4. **The overview.** One line with the state of the whole; then what needs somebody, each with what happened, what it means and a button or link to the place that mends it; then a few figures: households, dollars this month, the last backup, the next job. When all is well it is short and says so.
5. **For a desk.** Tables where things are compared, using the width; on a phone each row becomes a block and nothing scrolls sideways but a wide table of results. The same tokens, type and components as the rest (`docs/design/tokens.css`, shadcn/ui), closer together. Everything works by keyboard. A target stays 44 px on a phone.
6. **Words.** Each page opens with a sentence. A term the household's app does not use, such as _shared job_ or _learner_, is explained where it first stands. An action says before it is taken what it does, and after it what happened; one that cannot be undone is set apart and asks as it does today. An empty part says what will stand there and how it begins.
7. **Charts**, each only where the data is already there: dollars this month against the limit, by household; the results of a strategy with their intervals against the engine, where a bar that crosses the line reads as _no clear difference_. Each has its figures as text beside it. Drawn in SVG or CSS with no new library, unless the report gives a reason. The content security policy allows no inline style in the served page: check that what is drawn passes it.
8. **The data.** `/api/system` answers for the whole page today. Split it only where a page would otherwise read much that it does not show. Every new route takes the rule `system` in `src/auth/access.ts` and a line in its test, and reads through the role `stralgo_system`. A month-by-month history of costs is shown only if the role can read it already: this ticket widens no view.
9. **Old links.** `needs` names a part of the page; it now names a page. Anything that points to `/system#…` is mended.
10. **One sign-in.** `/sign-in` takes any account. The server finds its kind, sets that kind's cookie and no other, and leads the system admin to `/system` and everybody else where they go today.
    - The two cookies, their lifetimes (30 and 90 days) and what each is read for stay as they are. Signing in as one kind, or out of it, leaves the other's session alone.
    - The page opens for somebody who is signed in already, or nobody could add the second session.
    - The kind shows only after the right password: a wrong one gets the same words whoever has the name, and one try counts once against the limit on attempts.
    - `next` is followed only to a page the account may open: never to `/system` for a household's account, nor to a household's page for the system admin.
    - `/system` with no system session, and its sign-out, lead to `/sign-in`. Where several households are off, or there is no system admin, `/system` goes on answering 404.
    - `/system/sign-in` and its route go, with their lines in `src/auth/access.ts`. An old bookmark of it leads to `/sign-in` while there is a system admin. `/system/join`, the page of the one-time link, stays.
11. SPEC §8.3 says "one dashboard": it is changed in this ticket, with a decision in §11, and so are its words on two sign-ins and `docs/several-households.md`, which tells people to bookmark `/system/sign-in`.

## After the deploy

1. The maintainer opens the pages at a desk and on a phone, and says what is still unclear.

## Acceptance criteria

- [ ] **AC1**: Everything that could be done on the one page still can.
  - _Verify (browser):_ a list of every figure and action of `main`'s `/system`, each ticked off on the page where it now stands.
- [ ] **AC2**: The overview says whether the server is well.
  - _Verify (browser):_ with nothing wrong; with a failed job, a household at its limit, a missing key and an old backup, each alone and all at once. Each leads to the page where it is mended.
- [ ] **AC3**: It is made for a desk and works on a phone.
  - _Verify (browser):_ every page at 1280×800, 1920×1080, 900 px and 390×844, in Chromium and WebKit, light and dark: no page moves sideways, and the side bar and its phone form reach every page. By keyboard alone a household's limit is changed and a backup asked for.
- [ ] **AC4**: It sees no more than before, and nobody else sees it.
  - _Verify (unit):_ the test of T149 over every reply under `/api/system` covers the new routes. Every new address answers 404 to a household's member and admin, and with `SEVERAL_HOUSEHOLDS` off.
- [ ] **AC5**: A chart says the same as its figures.
  - _Verify (unit, browser):_ with no result, one household, several, a limit of 0 and no limit. No colour alone carries a meaning, and the browser reports no breach of the content security policy.
- [ ] **AC6**: The household's pages are as they were.
  - _Verify (browser):_ _Status_, _Settings_ and _AI features_ of a household's admin, before and after.
- [ ] **AC7**: One sign-in serves everybody, and the two sessions stay apart.
  - _Verify (browser, api):_ from `/sign-in` a member, an admin and the system admin each land on their own pages. One browser holds a household's session and the system admin's at once, and signing out of either leaves the other. A wrong password gets the same reply for a member, for the system admin and for a name nobody has. A `next` of the other kind is not followed. With `SEVERAL_HOUSEHOLDS` off nothing about `/sign-in` has changed.
- [ ] **AC8**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
