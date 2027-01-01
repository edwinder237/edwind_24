# Status

Kept by pm. Last updated 2027-01-01, after the first release went live.

## Done

- 2026-12-28 · Organisations are no longer locked out when Stripe doesn't know a stored subscription ID (pull request 3).
- 2026-12-28 · Production installs again: `@mui/x-tree-view` is pinned to a published version (pull request 4).
- 2026-12-28 · Production is live from `main` at `a6ebd3d`, on edbahn.app and edwind.ca. The deploy is confirmed. The login itself has not been tested by a person.
- 2026-12-28 · MUI assessed: 5.14.8 today, 9.6.0 is the latest. Upgrade in stages; don't switch library.
- 2026-12-28 · GOMAD v3.1 installed as a light install.
- 2026-12-28 · The backend report is finished. It is private to the owner.
- 2026-12-28 · The owner decided the repository stays public for now.
- 2026-12-28 · The owner approved the GOMAD install; it is merged (pull request 5).
- 2026-12-28 · Customers can no longer assign the platform owner role (pull request 6, M1.1). Checked, security-reviewed, merged and live: production runs `main` at `b7a58f8`.
- 2026-12-28 · pm wrote one plan for the three streams in `docs/plan.md`, and the owner approved it.
- 2026-12-28 · The platform owner gets through the subscription lock (pull request 7, M1.2). Checked, security-reviewed, merged with the owner's approval and live: production runs `main` at `32d3d9f`. The owner logged in and confirmed it works.
- 2026-12-30 · The main session now gives the "go" (`docs/decisions/2026-12-30-the-main-session-gives-the-go.md`).
- 2026-12-30 · M0: 8 of 14 done. M1: 10 of 16 (M1.1, M1.2, M1.6a, M1.6, M1.6b, M1.8, M1.9, M1.10, M1.11, M1.13). M2: 4 of 9.
- 2026-12-30 · M3 is done, 2 of 2: MUI 5.18 with the free date picker (pull request 150), and the agenda spacing fix (pull request 158).
- 2026-12-30 · The first half of M5.11, a check for names that nothing defines, is live (pull request 156).
- 2026-12-30 · The first halves of M5.9 (one checked list of settings) and M5.10 (plain error texts) are live (pull requests 162 and 159).
- 2026-12-30 · Live: the package updates (81), the calendar change (82) and the owner console's own list (83). The owner tested the invitation, the sign-in and the console: all work.
- 2026-12-30 · Live: billing dates, cancel and reactivate, and the Stripe sync follow one set of rules (147, 154, 157, 164, 168).
- 2026-12-30 · Live: the agenda opens on today and the daily notes save on their own day (161, 163, 167).
- 2026-12-30 · Live: calendar entries and invitations use only the organisation's own records (166), and one permanent test asks every route for another organisation's records (148).
- 2026-12-31 · Live: the payment page asks Stripe first and doesn't open by itself, with one Stripe customer per organisation (170, 173).
- 2026-12-31 · Live: linked records, names and counts come only from the organisation's own records, with a permanent test over every link in the schema (172, 175).
- 2026-12-31 · Live: people are created in one place, a username that is taken no longer stops an invitation, an email address counts the same in capitals and small letters, and somebody who never signed in can be invited again (169, 174, 176, 177, 178). The owner signed out and in again afterwards: it works.
- 2026-12-31 · Live, with new sign-ups still paused: a sign-up asks for a code sent by email (181), and somebody who starts with Google reaches the onboarding (182). Issue 180.
- 2026-12-31 · Live, with new sign-ups still paused: EDWIND sends the sign-up code by its own email, with limits on asking for and trying codes; sign-in and sign-up need a confirmed address; a sign-up that stopped goes on where it stopped (187, 215, 225, 238). Issue 180.
- 2026-12-31 · Live: billing. The locked page leads to payment or to another organisation (184, M4.8). Stripe events that arrive together end in the newest state (193). An ended subscription makes room for a new one, and changes are written only over what was read (199, 201). Ending, changing or cancelling billing leaves alone what belongs to somebody else (224, 231).
- 2026-12-31 · Live: removing an organisation or a person. The owner console says who goes with it and who stays, and a deletion goes on only when the billing has ended (212, 217, 218). One check of an organisation's state for every route (203, 205). A membership that ended stays ended, and a request counts only with a record of its person (210, 233).
- 2026-12-31 · Live: a change of role or membership counts at the next request (227). Limits, usage and role follow the selected organisation (241). Screens use the signed-in organisation and person (186). The owner console counts people per role and organisations per billing state (190, 208).
- 2026-12-31 · Live: lighter reads. The training report reads its records page by page in the database (229). The projects list and the agenda read only the fields they show (213, 234). The project page uses one ID type and keeps to its own project (240, 236).
- 2026-12-31 · Live: screens. The edit dialog for an event opens again after closing (235), the group manager adds and removes the chosen person (222), a sub-organisation's name saves (223), light mode is readable (200, 202), the app's own code is ready for MUI 6 (197), and a picture check catches changes to the look (216, 226).
- 2026-12-31 · Live: server. The trainer schedule PDF is made without a browser (194, 219). Logs give the facts of a failure only (185, 188, 189, 191). One constants module and lint rules as errors (206, 207). The first scheduled job is recorded (198).

- 2026-12-31 · Live: sign-in. A first sign-in with an address that isn't confirmed asks for a code of our own (246), and an older account at the sign-in service starts afresh at its first sign-in here (266). Issue 244. The owner approved the code screen and its wording.
- 2026-12-31 · Live: people and roles. One person can be switched off in one organisation, with a way back (239). The last admin who is on stays an admin, and the user list shows the last sign-in (269). Inviting somebody holds nothing while the sign-in service is asked (272).
- 2026-12-31 · Live: one address for help, support@edbahn.app, on screens and in the invitation emails (261). The contact and feedback forms have clear limits and send one mail to the team (286).
- 2026-12-31 · Live: input checks are finished. The older routes look at a request first and say what is missing (268, 278, 283, 287). Every refusal has one shape (259).
- 2026-12-31 · Live: project page. A change refreshes only what shows it, in its own project, and a tab asks again after a minute (247, 253: M7.1 steps 2 and 3, now done). The real number of days, and a question before people are removed (271). Making a project sends one call, and the timeline filters no longer crash (277). "Duplicate" in a session's menu makes a copy (260).
- 2026-12-31 · Live: courses on the shared cache, all six steps: the list, modules and activities, the checklist, objectives, training plans, and the old courses store is gone (250, 256, 264, 265, 270, 273, 280, 284, 285). M7.3 is done.
- 2026-12-31 · Live: the training report covers all records, in its totals, groups, sorting, export and sign-off sheet (251, M7.9 step 2), and its people filter holds only what it shows (279). Reading its records by date was measured and is fast enough: nothing more is built for it. The agenda leaves removed people out in code (248).
- 2026-12-31 · Live: screens. The public pages' header fits a phone and reads in light mode (258, 267). The clients page really saves people, and a failed change keeps the project list (282). The test database reads list defaults as the database gives them (242).
- 2026-12-31 · Live: in an organisation with several sub-organisations, new records go into the one the person selected (288, M4.12, issue 59).
- 2026-12-31 · Live: access. A change of role or plan counts at the next request, also when it gives more, and people are counted one way for the plan's limit (301, 303, 316). Issue 52 is closed. Another tab follows a switch, a sign-out or any other change of organisation (309, 315). The sign-in code logs the facts of a failure only (322).
- 2026-12-31 · Live: the training plan import. It keeps to the working hours, answers when it is done, goes on after lunch, never overlaps and counts every module of a course (291, 305, 328). A session can't end before it starts (299).
- 2026-12-31 · Live: people are imported one by one with the same checks as adding one, and the import says what was saved (294, 297).
- 2026-12-31 · Live: screens. MUI 6 with date pickers 7 (298, 321). Pages with example numbers say "Example" (311). The contact form's answer shows in the form (290). Dates stay and a refusal gives its reason (302). Each notice stays six seconds (327).
- 2026-12-31 · Live: the organisation, its subscription, the owner console, and users and roles are on the shared cache (295, 313, 318).
- 2026-12-31 · Live: server. Every call goes to a route that takes it (296). Fixed values are written once, and a build says which settings are missing (304, 320). The logo follows the rules of every other picture (308). The AI summary says when it couldn't be made or takes too long (310, 317). The sign-up counter ends its step when it is stopped halfway (314).
- 2027-01-01 · Live: sign-in rules (issue 306). "Sign out everywhere", for the person and for an admin (324). Automatic sign-out, with a warning, and signing in again over the page so that what was typed stays (347). The owner said the sign-out looks OK; the issue closes after his try.
- 2027-01-01 · Live: the signed-in person. A failed answer about them is not a sign-out, and only a person counts as an answer (323, 336). A failed lookup in the session check answers "try again" (334). One's own account tells "no longer there" from "the service didn't answer" (341).
- 2027-01-01 · Live: refusals and failures. Every screen says why the server refused (352). The usage log keeps a short reason for a failure (345). A build stops when a needed setting is missing, and a failed picture upload is said (333).
- 2027-01-01 · Live: days and hours on the project's clock. The training report, the training records, the invitations and the trainer schedule put each session on its day in the project (340, 342, 348; issue 331 closed). The import plans on the project's clock, can give a project its time zone and says which one it uses (337, 339, 343).
- 2027-01-01 · Live: saving part of a record keeps the rest, for a course and every other route that updates a record (346, 350; issue 344 closed). The attendance rate counts only people who are marked (332; issue 326 closed).
- 2027-01-01 · Live: sub-organisations, my team and the configuration tabs are on the shared cache (330, 338, 349), and a table with a computed column exports instead of crashing (351).
- 2027-01-01 · Live: the last of M7.5, issue 293 closed. The header's switcher and feedback are on the shared cache, and its lists show only the newest answer (354, 364). The tests for automatic sign-out watch two more rules (353).
- 2027-01-01 · Live: M4.3, issue 50 closed. One client for the sign-in service, with time limits (358). The older sign-in module is gone, and a new course names its author (367). One's own name is saved only when the sign-in service has it (363). The hand-over of the sign-in code (M4.2, issue 49) is closed.
- 2027-01-01 · Live: a person keeps their place in each organisation they belong to (369, M4.16, issue 214 closed).
- 2027-01-01 · Live: the agenda shows and takes hours on the project's clock (366, issue 335 closed), and two answers say their time zone (368).
- 2027-01-01 · Live: recorded attendance stays when a session's groups change, and "Edit Event" saves the groups only when they were changed (361, 371; issue 359 closed). Copies are whole, and answers say what the database holds (365, issue 360).
- 2027-01-01 · Live: M5.1 started. A route says what it accepts and gets only that (357), first for a course's modules (370).
- 2027-01-01 · Live: a course's activities, objectives and checklist say what they accept, and its version counts real changes (373). This is the last change that went live.
- 2027-01-01 · The owner decided how schema changes reach production: only adding, by the production build, just before a version goes live (`docs/decisions/2027-01-01-schema-changes-reach-production.md`).
- 2027-01-01 · The owner decided that changes go live in one release, with his yes to it (`docs/decisions/2027-01-01-changes-go-live-in-one-release.md`).
- 2027-01-01 · Live: the first collected release (pull request 415, `main` at `740b152`). The database can sleep when nobody works, the app runs next to it, recorded attendance stays, the notes of a session stay, and a sub-organisation's deletion checks first what is still in it. Nothing in the database changed; recording the baseline follows later. The owner signed in and opened a project: it works. The second to fifth releases are ready on branches and wait until the owner asks.

## Collected, not live

Reviewed, tested with the full build, and on the collecting branch. **None of this is live.** It goes live in one release, when the owner says yes to it.

- 376, two parts: deleting a sub-organisation says everything that is still in it; two small checks when the place where somebody works changes.
- 377: a course, its instructors and its roles say what they accept, and its history names every field (M5.1).
- 378 and 381: recorded attendance stays when groups change and when somebody leaves a project (`docs/decisions/2027-01-01-recorded-attendance-stays.md`).
- 379: migrations, with a baseline, two checks on every pull request, and a build step that applies them (M0.4, M8.2).
- 380, two parts: a refused change says why, a page that couldn't be loaded can be tried again, and notifications are asked for only while somebody is there (M5.10).
- 382: only `main` deploys; a push to another branch makes no deployment.
- 383: the people of a session say what they accept, and recorded attendance stays when somebody moves to another session (M5.1).

Prepared, not collected: 385, functions in the database's region (M2.7). It waits for the owner's yes to it, and costs nothing extra.

## In progress

Who works on what now, in this order:

- **Platform:** M7.2, Redux Toolkit 2 (issue 362). Then Next.js 16 (M8.1, issue 374).
- **Back-End:** M5.1 (issue 355): the people of a project.
- **Tenancy and access:** M5.2 piece a (issue 372): the list of who owns each model.
- **Front-End:** the screen halves of issue 360, and windows that keep what was typed.

Also open:

- Issue 306: sign out everywhere and automatic sign-out are live; it closes after the owner's try.
- Issue 180 stays open until the owner has tried a sign-up.
- M1.12: one unused route is left. Deleting it is the owner's decision.
- M1.7, one key per job, is built and tested on the branch `claude/session-keys`, without a pull request. It waits for the owner: one new setting on the host first, then the merge, then everyone signs in once more.

## Next

- After Next.js 16: MUI 6 straight to 9 in one piece of work (M6.2 to M6.4), then a look at what Next.js can take over so that heavy packages can go (`docs/decisions/2027-01-01-next-16-before-mui-7-and-9.md`).
- The real Dashboard, when the owner has chosen A or B.
- M4.19, issue 312: the page for a new password, after two readings at the sign-in service.
- The rest of wave 1 in `docs/plan.md`: M0 (a protected `main`, M0.2, is still open), M1 and M2.

## Blocked

- Saving logos and pictures on the live site needs one storage setting on the host. The owner has the steps.

## Waiting on the owner

Questions for the owner are the open issues labelled `needs-owner`. New sign-ups are paused, by the owner's choice.

1. Yes to the release that puts the collected changes live.
2. Removing old packages: asked, no answer yet.
3. M4.15: bringing back, at a reactivation, the people switched off with it. Its pictures wait for his answer.
4. Functions in the database's region (M2.7): prepared, nothing extra to pay.
5. Look at two settings of the sign-in service, then try one sign-up, before sign-ups open again.
6. The Dashboard: version A or B. Then trying the sign-out, and the storage setting.
7. Label colours: a question of their own, apart from the MUI 6 update.
8. Whether lists hide deleted records (M5.2).
9. The rest is in "Waiting on the owner" in `docs/plan.md`.
10. Finish checkout for the organisations the old code had marked canceled. Their names are not written here: the repository is public.
