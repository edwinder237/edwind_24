# Plan

The source of truth for progress. Sessions read it before answering anything about progress. Kept by pm.

**Approved by the owner on 2026-12-28.** Written by pm, it joins the plans of the three working sessions (tenancy and access, back end, front end) into one. Work starts wave by wave as set out below; an item marked `needs-owner` still waits for the owner's answer.

Security detail is not written here: the repository is public. Where an issue says "the private report", the detail is in the Back-End session's private report, and the main session briefs the session doing the work.

## In one minute

- **First, the safety net:** a check on every pull request and a protected `main`, before anything else merges.
- **Then the locked doors:** the urgent security fixes, split between the Tenancy and access session and the Back-End session, merged one at a time with the owner logging in after each sign-in change.
- **At the same time:** security patches for the libraries, the hosting settings, and MUI step 1, through one queue for package changes.
- **Then two big tracks side by side:** the server work ("one way to do each thing", with the new tenancy and access service) and the MUI upgrade to 9. They touch different files.
- **Then the browser side:** one way to fetch data. Next.js 16 comes before MUI 7 and 9, by the owner's choice on 2027-01-01; the database clean-up after.

## Live and collected

Since 2027-01-01 changes go live in one release (`docs/decisions/2027-01-01-changes-go-live-in-one-release.md`). So a change is in one of three states:

- **Live:** in production. The last change that went live is pull request 373.
- **Collected:** reviewed and on the collecting branch, **not live**. It goes live with the next release, when the owner says yes to it. Collected now: 376 (two parts), 377, 378, 379, 380 (two parts), 381, 382 and 383.
- **Prepared:** reviewed, not collected, because it waits for the owner's yes to it first. Now: 385 (functions in the database's region, M2.7).

"Done" in the table below counts closed issues. A collected change does not close its issue: it closes when the change is live.

## Story

- **Problem:** EDWIND is live and every merge goes straight to production with nothing checking it. Sign-in and organisation boundaries need hardening, the main libraries are behind and carry published advisories, and the code does the same jobs in several different ways on the server and in the browser.
- **For:** the organisations that run their training on EDWIND, and the owner, who runs the platform.
- **Done when:**
  - no change reaches production without a passing check;
  - a request without a valid verified session is refused, and one organisation can never reach another's records (proved by tests);
  - sign-in, roles, permissions and billing are answered by one tenancy and access service;
  - every API route uses one database client, one input check and one declared permission;
  - the browser reads server data one way only;
  - MUI is on 9, Next.js on 16, and the database migrations replay on an empty database.

## The plan at a glance

In GOMAD an epic is a milestone. Streams: **Platform** (safety net, hosting, packages), **Tenancy** (sign-in, roles, Stripe), **Back end** (API, server services, data layer), **Front end** (MUI and screens).

Counts are the issues on GitHub on 2027-01-01, checked again after pull request 383 was collected. Later epics get their issues when their wave starts, so some plan items have none yet.

| Epic | What it is | Stream | Depends on | Gates | Issues on GitHub | Status |
| --- | --- | --- | --- | --- | --- | --- |
| M0 | Safety net: pull-request check, protected `main`, rollback, tests, error tracking, previews | Platform | Nothing | needs-owner (3), needs-security (3) | 14 | 8 of 14 done. M0.4, how schema changes reach production, is collected (379; `docs/decisions/2027-01-01-schema-changes-reach-production.md`) |
| M1 | Locked doors: the urgent security fixes | Tenancy + Back end | M0.1–M0.5 for most merges | needs-security, needs-owner | 18 | 11 of 18 done. The sign-up and first sign-in codes (issues 180 and 244) are live |
| M2 | Patched and lean: library patches, unused packages, hosting settings | Platform | M0.1 | needs-owner, needs-security | 9 | 4 of 9 done. M2.5 is live and waits for one real Microsoft calendar connection. M2.7 is prepared (385) and waits for the owner's yes |
| M3 | MUI step 1: 5.18, paid date-picker package removed | Front end | M0.1 | None | 2 | Done, 2 of 2 |
| M4 | Tenancy and access service: sign-in, roles, permissions and Stripe in one place | Tenancy | M1 | needs-security, needs-owner | 19 | 6 of 19 done (M4.2, M4.3, M4.5, M4.8, M4.12 and M4.16). More work is live while its issues stay open. M4.15 waits for the owner |
| M5 | One way on the server: input checks, one database client, background jobs, one error shape | Back end | M1; M4.4 before the route move | needs-security, needs-owner | 7 | 0 of 7 done. 5 more plan items have no issue yet. The first halves of M5.9, M5.10 and M5.11 are live, and M5.7's PDFs. M5.1 (issue 355) goes area by area: courses are collected, the people of a session too. M5.2 (issue 372) has an agreed design |
| M6 | MUI 6, 7 and 9 | Front end | M3, M0.13, M0.14 | None | 3 | 1 of 3 done. 3 more plan items have no issue yet. MUI 6 is live; its issue closes after the owner's look. MUI 7 and 9 wait for Next.js 16 |
| M7 | One way to fetch data in the browser | Front end | M6 | needs-owner (1) | 22 | 17 of 22 done. 4 plan items have no issue yet. Started early, data part only: see M7 below. M7.2, Redux Toolkit 2 (issue 362), is under way |
| M8 | Platform and schema: Next.js 16, Prisma, database clean-up, first TypeScript | Back end + Platform | M5, M6; M8.1 only M7.2 | needs-owner, needs-security | 1 | 0 of 1 done. 6 more plan items have no issue yet. M8.1, Next.js 16 (issue 374), moved up: after M7.2, before MUI 7 and 9. M8.2, the migration baseline, is collected (379) |
| Release | Live payments | Tenancy | Only if the owner asks | needs-security, needs-owner | None yet (2 plan items) | Not planned yet |

## Waves

| Wave | Runs at the same time | Starts when |
| --- | --- | --- |
| 1 | M0, M1, M2, M3, and M4's Stripe webhook items | The owner approves the plan. M1's parts that have a go already started |
| 2 | M4 (the rest), M5, M6 | M1 is done. M6 also needs M3, previews (M0.13) and the key-screen list (M0.14). MUI 7 and 9 (M6.2 to M6.4) wait for Next.js 16 (M8.1) |
| 3 | M7, alongside the end of M5 | M6 is done. M7's data part started early: see M7 |
| 4 | M8 | M5 and M6 are done. Next.js 16 (M8.1) moved up on 2027-01-01: right after M7.2, before MUI 7 and 9 (`docs/decisions/2027-01-01-next-16-before-mui-7-and-9.md`) |

Why this order:

- **M1 before M4 and M5.** M4 and M5 rebuild the same sign-in, organisation and route code that M1 fixes. Fixing first closes the risk sooner; rebuilding first would leave it open for weeks.
- **M4 before M5's route move.** The route move touches every API route once, adding the database client, the input check and the permission. The permission option (M4.4) must exist first, or every route is touched twice.
- **M6 beside M5.** MUI changes screen files; M5 changes API and server files. They don't collide.
- **M7 after M6.** Both touch the same screen files. See "UI-wide changes" below.
- **Next.js 16 before MUI 7 and 9** (the owner, 2027-01-01). Redux Toolkit 2 (M7.2) first, then Next.js 16 (M8.1), then MUI 6 straight to 9 in one piece of work (M6.2 to M6.4).

### The package queue

Only one open pull request at a time may change `package.json` or `pnpm-lock.yaml`. A session may prepare its change on a branch, but opens the pull request only when it holds the slot. The main session holds the queue and hands out the next slot after the previous one is merged and the deploy is confirmed.

| Slot | Change | Issue |
| --- | --- | --- |
| P1 | Next.js 15.5.31 | M2.1 |
| P2 | Test runner | M0.5 |
| P3 | Pin Node | M0.6 |
| P4 | axios 1.22 or later | M2.2 |
| P5 | MUI 5.18, paid date-picker package removed | M3.1 |
| P6 | Remove unused packages | M2.4 |
| P7 | Error tracking library (may jump ahead once the owner picks a provider) | M0.12 |
| P8 | Microsoft calendar library and uuid | M2.5 |
| P9 | Spreadsheet parser (once the owner picks one) | M2.6 |
| P10 | Input validation library: not needed, M5.1 uses no package | M5.1 |
| P11–P14 | MUI 6, MUI 7, MUI 9, MUI X | M6.1–M6.4 |
| P15 | Background job library (once the owner picks a provider) | M5.5 |
| P16 | Redux Toolkit 2, packages removed | M7.2 |
| P17 | Next.js 16 | M8.1 |
| P18 | Prisma | M8.3 |

Since 2027-01-01 the order is P16 (M7.2), then P17 (Next.js 16, M8.1), then P12 to P14 (MUI 7, 9 and MUI X) in one piece of work.

### Sign-in and roles: who goes first

Two sessions work in sign-in code during M1. The order:

1. **Tenancy and access merges first.** Its two changes in review now, then the billing-exempt flag. They are small, already approved, and they unlock the owner.
2. **Back-End rebases on them**, then merges verified sessions, then platform-admin access, then the organisation checks area by area.
3. **During M1, Back-End holds the shared sign-in files** (the API scope wrapper, the page guard, the sign-in callback). Tenancy and access works on Stripe files meanwhile (M4.9, M4.10).
4. **After M1, ownership moves.** Back-End hands the sign-in, organisation-context and platform-admin code to the Tenancy and access session (M4.2), which leads M4. Done in practice on 2027-01-01: that code belongs to Tenancy and access.

| Files | Owner during M1 | Owner from M4 on |
| --- | --- | --- |
| Sign-in, sessions, organisation context, page guard | Back-End (after Tenancy's merges) | Tenancy and access (handed over, M4.2) |
| Roles, permissions, platform admin, owner console | Back-End (platform admin), Tenancy (role choices) | Tenancy and access (handed over, M4.2) |
| Stripe, subscriptions, plans, signup and onboarding | Tenancy and access | Tenancy and access |
| The shared route wrapper (`createHandler`) | Back-End | Shared: one open pull request on it at a time. Input checks (M5.1) first, then the permission option (M4.4), which waits for the owner's role table (M4.1) |
| Database client, API routes, server services | Back-End | Back-End |
| Screens, components, themes | Front-End | Front-End |

### UI-wide changes: one at a time

The MUI codemods touch hundreds of screen files; the move to one data layer touches many of the same files.

- **MUI 6, 7 and 9 finish before M7 starts.** A codemod can be re-run on a fresh `main`; hand-written data-layer moves can't. And a visual break must be traceable to one change.
- **While a MUI stage is open,** other changes to screen files stay small, and the codemod branch is regenerated from the latest `main` just before review.
- **Tenancy and access screen changes** (the role dropdown, the locked page) go in before MUI 6 starts or between stages.

### The safety net: what must land before what

| Before | What must be in place |
| --- | --- |
| Any other merge | M0.1 check on every pull request, M0.2 protected `main`. Only exceptions: the two Tenancy changes handed over before this plan (checked by hand, as `CLAUDE.md` asks until the check exists), and documents |
| The first database change | M0.4 the steps for changing the production schema, tried on a copy |
| The first sign-in merge | M0.3 rollback steps, M0.5 test runner. Tests ride in the same pull request as the change. Error tracking (M0.11, M0.12) if the owner has picked a provider; if not, ops watches the host's logs for the first hour |
| The first UI-wide change (M6) | M0.13 previews on a separate database, M0.14 the key-screen list |

### First merges, in order

1. M1.1 and M1.2 are live (2026-12-28), and the owner has logged in.
2. M0.1 the check, then M0.2 protect `main`.
3. P1 Next.js 15.5.31. A smoke check: sign in, open a project.
4. P2 test runner.
5. M1.3 and M1.4 the billing-exempt flag (column first, then code), then M1.5. The owner logs in.
6. M1.6 verified sessions. The owner logs in; every user signs in again once.
7. M1.9 platform-admin access, M1.7 session keys, M1.8 fields.
8. M1.10 organisation checks, one area at a time, M1.11, M1.12, M1.13.

Package slots P3 to P6 fit between these, never between a sign-in merge and the owner's check of it.

## Sessions, models and effort

The main session sets model and effort only for sessions it starts. For a session that already exists, the table says what the owner should switch it to.

| Session | Exists? | Role | Epics | Model and effort | Ultracode | When |
| --- | --- | --- | --- | --- | --- | --- |
| Main | Yes | Main | Reviews, merges, the package queue | Fable 5.2, xhigh | Off | Now |
| pm | Called by the main session | pm | Plan, issues, status | Opus 5.5, high | Off | Now; light use once issues exist |
| ops | New | ops | M0 ops items, M1.3 and M1.5, M2 hosting, M8.2 | Opus 5.5, xhigh | Off | On plan approval |
| Platform eng | New | eng | M0 eng items, M2 package items | Opus 5.5, high | Off | On plan approval; ends when M2 is done |
| Tenancy and access (today "Subsription service") | Yes | eng | M1.1–M1.4, M4, Release | Switch from Fable 5.2 high to **Opus 5.5, xhigh** | Off | Now |
| Back-End | Yes | eng | M1.6–M1.13, M5, M8 | Switch from Fable 5.2 xhigh to **Opus 5.5, xhigh** | On only for the M5 route move (M5.3) | On the main session's message |
| Front-End | Yes | eng | M3, M6, M7 | Switch from Fable 5.2 xhigh to **Opus 5.5, high**. Back to Fable 5.2, xhigh for M7.6 and M7.7 only | Off (codemods run as commands) | On the main session's message |
| security | Called per pull request | security | Every `needs-security` pull request | Opus 5.5, xhigh | Off | Per pull request |

Why:

- **Opus 5.5 at xhigh for security-heavy code** (M1, M4, M5's tenancy parts), as GOMAD advises: Fable's extra safeguards can push such work back to Opus anyway.
- **Fable 5.2 only where judgement matters most:** the main session's reviews, and the project-page rework in M7 (two older data layers removed from the busiest page).
- **Ultracode for one bulk task at a time:** the M5 route move. The MUI stages run their codemods as commands and don't need it.
- **A new Platform eng session** takes the package and safety-net work so the two security sessions stay on security.
- **Rename "Subsription service" to "Tenancy and access"**, so its name matches its epic.

### If usage runs short

Drop in this order, and never below a role's minimum in `CLAUDE.md`:

1. Pause M3 and M6. MUI is not urgent.
2. Platform eng and Front-End to Sonnet 5.5, medium.
3. pm to Haiku 5.5, low. ops to Sonnet 5.5, medium.
4. Main session from Fable 5.2 to Opus 5.5, xhigh.
5. Last: Back-End and Tenancy and access stay on Opus 5.5, xhigh until M1 is merged; the security reviewer never below Sonnet 5.5, high.

Never stop with a sign-in change half-merged: finish and merge the open pull request, confirm the login, then pause. No ultracode while usage is short.

## How each change goes in

1. **eng hands over** a pull request that references its issue, with the three checks run (the M0 check once it exists) and tests for anything touching sign-in, organisations or billing.
2. **The main session reviews:** code review, tests, and a Fable review where security is involved.
3. **The security reviewer** looks at every `needs-security` pull request. While the repository is public, findings go to the main session, never into the pull request.
4. **The main session collects it** on the collecting branch, after the tests and the full build there. Nothing merges into `main` by itself: a merge is a production deploy.
5. **A release** is one pull request from the collecting branch into `main`, with the owner's yes to that release. ops watches the deploy and has the rollback ready.
6. **The owner logs in** after any change to sign-in or billing, and replies "login ok". No second sign-in or billing merge before that.
7. **pm closes the issue,** updates the status and logs any lesson.

Approving this plan approves the code deletions it lists (unused routes, packages and files). Deleting data, accounts or services still goes to the owner each time.

## Waiting on the owner

Most urgent first. Once the plan is approved, each becomes an issue labelled `needs-owner`.

1. ~~Say "go" in the Back-End session.~~ No longer needed: the main session gives the go (2026-12-30).
2. **The repository's visibility, and the private report's first actions.** The main session briefs you privately.
3. ~~Approve this plan.~~ Done 2026-12-28.
4. **Switch the three existing sessions' models** as the table says.
5. ~~Log in after the platform-owner lock change merges (M1.2).~~ Done 2026-12-28.
6. **Name the organisations to mark billing-exempt** (M1.5), privately.
7. ~~Who is on the platform-admin list (M1.9).~~ Done: only the owner.
8. ~~Accept that every user signs in again once (M1.6).~~ Done: verified sessions have shipped.
9. ~~Go or no-go on MUI step 1 (M3).~~ Go, 2026-12-30.
10. **Error tracking and uptime alerts:** which provider (M0.11).
11. **Previews:** the build cost and a separate database copy (M0.13).
12. **Key screens to click through** after UI changes (M0.14).
13. **Hosting:** functions in the database's region (M2.7; prepared, pull request 385, nothing extra to pay) and Fluid compute (M2.8).
14. **Check the database connection address** in the host (M2.9). Only you can see it.
15. **Read the Stripe webhook's API version** (M4.9), through Claude in Chrome.
16. **Which spreadsheet parser** replaces the unpatched one (M2.6).
17. **Who may do what:** the role and permission table (M4.1).
18. **Which plans, limits, prices and trial length are right** (M4.11).
19. **The organisations the old code marked canceled:** checkout or exempt (M4.14).
20. **Email wording** that names one customer (M4.13).
21. **Background jobs provider** (M5.4).
22. **Screens that show sample data:** hide or build (M7.12).
23. **Try one sign-up** before sign-ups open again (issue 180).
24. ~~The new screen for a code at a first sign-in.~~ Approved with its wording, 2026-12-31 (`docs/decisions/2026-12-31-code-screen-approved.md`).
25. **An instructor who teaches for several organisations** (M4.17, issue 245): a change to the production database.
26. **Label colours,** apart from the MUI 6 update.
27. **The Dashboard:** version A or B.
28. ~~The look of "Sign out everywhere" (M4.18).~~ "Sign-out looks OK", 2027-01-01 (`docs/decisions/2027-01-01-sign-out-looks-ok.md`). Trying it is left.
29. ~~One storage setting on the host, so that logos and pictures can be saved.~~ Parked by the owner, 2027-01-01: later, see Parked.
30. **Two new fields on courses** for the import (`docs/decisions/2026-12-31-import-goes-on-after-lunch.md`): a change to the production database.
31. **"% Complete" on a project:** with attendance in it, as today, or without.
32. **Two readings at the sign-in service** for Change Password (M4.19, issue 312).
33. **The pictures of a reactivation** that brings back the people switched off with it (M4.15, issue 204).
34. **Lists hide deleted records** or not (M5.2, issue 372, piece c).
35. **Each package Next.js 16 could replace:** removing it needs a yes (M8.1).
36. **The parked items** below, and live payments (Release).
37. ~~The release: yes to putting the collected changes live in one release.~~ The first one was merged on 2027-01-01 (pull request 415). The next ones wait until the owner asks for them (`docs/decisions/2027-01-01-the-owner-says-when-a-release-goes-live.md`).
38. **Removing old packages:** asked, no answer yet.

## Risks

| Risk | What the plan does |
| --- | --- |
| A sign-in change locks everyone out, with few tests | Tests in the same pull request, rollback steps ready (M0.3), one sign-in merge at a time, the owner logs in right after, ops watches the first hour |
| Two sessions in the same files | The file ownership table, the merge order, one open pull request per shared file, one package slot at a time |
| Usage runs out mid-epic | Small issues that each end in a merge, the drop order above, one ultracode task at a time, never a half-merged sign-in change |
| A production database change goes wrong | Only adding, applied by the production build just before a version goes live; if it fails, the live version stays; a restore point before each release with migrations (`docs/decisions/2027-01-01-schema-changes-reach-production.md`). Anything else needs the owner's own permission |
| A merge breaks production with no check | M0.1 and M0.2 before anything else |
| MUI regressions are visual and the build misses them | Previews on a separate database (M0.13), the key-screen list (M0.14), one MUI version per pull request |
| Security detail ends up in a public file | This plan names purposes only; findings go to the main session; the owner decides on visibility (M1.14) |
| Next.js 15 stops getting security patches | Next.js 16 (M8.1) moved up on 2027-01-01, right after M7.2 and before MUI 7 and 9. Undo is the host's previous deployment |

## Rough size

- The private backend report estimates its four phases at **10 to 15 weeks of work for one developer**, not counting MUI. There is no estimate yet for MUI 6 to 9 or for the tenancy and access service.
- **Parallel sessions can shorten:** the security fixes (two sessions plus Platform eng and ops), MUI (fully beside the server work), the route move (ultracode), and the package bumps (a cheaper session).
- **Parallel sessions cannot shorten:** one merge at a time (each is a production deploy), the main session's reviews, the security reviews (most of M1, M4 and M5), the owner's login checks, the package queue, the database changes, and the owner's decisions.
- **The likely limit is review and the owner's answers**, not coding. Answering the list above early is the biggest speed-up.

## Epics in detail

Each issue: what, the role that acts, done when, and its gate. "[P1]" marks a package-queue slot. "(split)" means the issue becomes one issue per area when it's created, proposed by the session doing it.

### M0 · Safety net

1. A check on every pull request: frozen install, full build, API route lint. It uses no secrets. **eng** · Done when a pull request shows it passing and a branch with a deliberate build error shows it failing.
2. Protect `main`: pull requests only, the check must pass, no force pushes. **ops** · Done when a direct push to `main` is refused.
3. Rollback steps: promote the previous production deployment. **ops** · Done when the steps are in `docs/operations.md` and ops has confirmed through the host's API that an earlier deployment can be promoted.
4. How schema changes reach production: check production's migration state on a database copy, then write the steps (copy first, apply, verify). **ops** · Done when the steps are in `docs/operations.md` and were tried once on a copy. The owner chose the method on 2027-01-01 (`docs/decisions/2027-01-01-schema-changes-reach-production.md`). Built and collected, not live: pull request 379, with the baseline of M8.2 and two migration checks in the pull-request check.
5. [P2] Test runner and a `test` script, run by the check. **eng** · Done when the check runs a real test and fails when it fails.
6. [P3] Pin Node to the version production runs, in `package.json` and `.nvmrc`. **eng** · Done when both files and the host agree and the build log shows that version.
7. Compare the environment variable names the code reads with those set on the host; report gaps to the main session privately. **ops** · Done when the report is delivered and `docs/keys.md` lists the agreed names.
8. Close pull request 1 if `main` already has what it sets. **ops** · Done when it is closed with a one-line reason.
9. No production build when a merge changes only documents. **ops** · Done when a documents-only merge makes no build and a code merge still does.
10. Labels and issues from the approved plan. **pm** · Done when the role and gate labels exist and every issue of M0 to M4 is in its milestone. Later epics get their issues when their wave starts.
11. Error tracking and an uptime check, alerts by email to the owner. **ops** · `needs-owner` (new provider), `needs-security` (it receives error data) · Done when a test error from production shows up and the owner gets the alert email.
12. [P7] The error tracking library in the app, with personal data filtered out. **eng** · `needs-security` · Done when production errors arrive with only the data the reviewer approved.
13. Previews for pull requests: behind the host's login, on a separate database copy, with keys that are not production's. **ops** · `needs-owner` (cost), `needs-security` (keys and data) · Done when a pull request gets a private preview where you can sign in, using a non-production database.
14. The key-screen list to click through after UI changes, agreed with the owner. **pm** · `needs-owner` · Done when the list is in this file.

Also collected, not live: only `main` deploys, so a push to another branch makes no deployment (pull request 382).

### M1 · Locked doors (urgent security fixes)

The owner gave his go for these on 2026-12-28. Detail in the private report and the Tenancy session's findings.

1. **Live since 2026-12-28.** Customers can't assign the platform owner role: one shared check used by the role API, invitations, signup and onboarding. **eng** (Tenancy and access) · `needs-security` · Done when merged, with a test that the role is refused.
2. **Live since 2026-12-28; the owner logged in and confirmed it.** The platform owner gets through the subscription lock: page guard, API wrapper and user API. **eng** (Tenancy and access) · `needs-security` · Done when merged and the owner has logged in.
3. Add the billing-exempt column to production, by the M0.4 steps (additive; approved 2026-12-28). **ops** · Done when the column is in production and the app runs unchanged.
4. Billing-exempt organisations: never locked, never sent to checkout, sub-accounts included. **eng** (Tenancy and access) · `needs-security` · Done when tests show an exempt organisation gets through and a normal unpaid one is still locked.
5. Mark the platform's own organisations exempt; the owner names them privately. The console setting comes in M4.7. **ops** · `needs-owner` · Done when the owner logs in to each without checkout.
6. Verified sessions on every request. **eng** (Back-End) · `needs-security` · Done when tests show a request without a valid verified session is refused and a valid one accepted, and the owner has logged in after the deploy.
   - Follow-ups: M1.6a, sign-out, failed sign-in and response headers (done). M1.6b, how a sign-in starts and returns (done; the owner's invitation test passed 2026-12-30).
   - Issue 180: a sign-up confirms the email address with a code (`docs/decisions/2026-12-31-sign-up-confirms-the-email.md`). **eng** · `needs-security` · Live; open until the owner has tried a sign-up.
   - Issue 244: a first sign-in with an address that isn't confirmed asks for a code too (pull requests 246 and 266). **eng** · `needs-security` · Live. The owner approved the screen and its wording (`docs/decisions/2026-12-31-code-screen-approved.md`).
7. Session keys: one key per job, derived once at start. **eng** (Back-End) · `needs-security`, `needs-owner` (the owner sets any new key value in the host and 1Password) · Done when a test covers it and the key is no longer derived per request.
8. API responses return only the fields a screen needs. **eng** (Back-End) · `needs-security` · Done when the responses listed in the private report use explicit fields, with a test for one.
9. Platform-admin access: the owner console behind a platform list that does not depend on customer roles. **eng** (Back-End) · `needs-security`, `needs-owner` (who is on the list) · Done when tests show a customer admin refused and a listed account accepted.
10. (split) Organisation checks on every API route, one pull request per area. **eng** (Back-End) · `needs-security` · Done when each area has a passing cross-organisation test.
11. Organisation checks in calendar sync. **eng** (Back-End) · `needs-security` · Done when a test shows a sync returns only the caller's organisation's events.
12. Retire debug, test and mock routes. **eng** (Back-End) · `needs-security` · Done when none remain and nothing in the app calls them.
   - One unused route is left; deleting it is the owner's decision. The older routes now also check what a request holds and say what is missing (pull requests 268, 278, 283, 286, 287).
13. Clean up the one-off scripts, as the private report asks. **eng** (Back-End) · `needs-security` · Done when the scripts take their inputs when run.
14. Record the owner's decision on the repository's visibility and the private report's first actions. **pm** · `needs-owner` · Done when the decision is in `docs/decisions/`.

**M1 is done when** tests prove a request without a valid session is refused and one organisation can't reach another's records, and the owner has logged in after the last merge.

### M2 · Patched and lean

1. [P1] Next.js 15.5.31. **eng** · Done when the build passes and, after deploy, sign-in and a project page work.
2. [P4] axios 1.22 or later. **eng** · Done when the build and the same smoke check pass.
3. The shared HTTP client retries only reads, never creates or changes. **eng** · Done when a test shows a failed create is sent once.
4. [P6] Remove the packages nothing imports (listed in the private report). **eng** · Done when they are gone and the build passes.
5. [P8] Microsoft calendar library and uuid to patched versions; Microsoft token refresh works. **eng** · `needs-security` · Done when a Microsoft calendar connects, syncs and refreshes its token on a preview.
6. [P9] Replace the unpatched spreadsheet parser in the two participant import dialogs. **eng** · `needs-owner` (which parser), `needs-security` (it reads uploaded personal data) · Done when both dialogs import a sample file correctly.
7. Functions in the database's region. **ops** · `needs-owner` · Done when the host shows the new region and production works. Prepared as pull request 385: one line in the repository, nothing extra to pay. Not collected: it waits for the owner's yes.
8. Fluid compute on. **ops** · `needs-owner` (changes how functions are billed) · Done when it is on and production works.
9. Confirm the database connection uses the pooled address, with a direct address for migrations. **ops** (eng adds the setting if needed) · `needs-owner` (only the owner can see the value) · Done when the owner confirms and the schema has what migrations need.

### M3 · MUI step 1

1. [P5] MUI to 5.18, and the paid date-picker package replaced by the free one in the one file that uses it. **eng** (Front-End) · Done when the build passes and the settings tab that used it works in a click-through.
2. Agenda cards sometimes load with extra space (issue 155). **eng** (Front-End) · Done when the agenda card's own rule always wins, shown over repeated loads.

### M4 · Tenancy and access service

One service for sign-in, organisations, roles, permissions and Stripe, as the owner asked. **Led by the Tenancy and access session.** It starts when M1 is done, except items 9 and 10, which can start in wave 1. It runs beside M5's first items; M4.4 must merge before M5's route move.

The boundary with M5: this service answers "who is calling, for which organisation, with which role, may they do this, and is the organisation paid up". M5's database client uses that answer to filter every query.

1. Who may do what: the role and permission table, starting from `docs/ROLES_AND_PERMISSIONS.md`. Drafted by the Tenancy and access session. **pm** · `needs-owner` · Done when the owner approves it and it is recorded in `docs/decisions/`.
2. Hand-over: Back-End hands the sign-in, organisation-context and platform-admin code to Tenancy and access, with a short note on the issue (issue 49, done 2027-01-01; the file table above is updated). **eng** (Back-End) · Done when the note is on the issue and the file table above is updated.
3. One access module: caller, organisation, role and billing state from the verified session; one WorkOS client; the older auth code removed (issue 50, done 2027-01-01: one client for the sign-in service with time limits, 358; the older sign-in module removed, 367; a name is saved only when the sign-in service has it, 363). **eng** · `needs-security` · Done when WorkOS is created in one place, the auth tests pass and the older middleware is gone.
4. A permission option on the shared route wrapper, read from the approved table. It comes after M5.1 on the same wrapper, and waits for the owner's role table (M4.1). **eng** · `needs-security` · Done when a test shows a role without the permission is refused.
5. No per-instance caches for roles or subscription state (issue 52, done 2026-12-31: pull requests 301, 303 and 316). **eng** · `needs-security` · Done when a role change takes effect on the next request.
6. Subscription status checked by the server on every request that needs it. **eng** · `needs-security` · Done when a test shows an unpaid organisation refused by the API and an exempt one let through.
7. The billing-exempt setting in the owner console, behind platform-admin access. **eng** · `needs-security` · Done when a listed account can set it and a test shows no one else can.
8. The locked page gets a way out other than logging out (approved 2026-12-28). **eng** · Done when a locked user can reach checkout from that page.
9. Read the Stripe webhook's API version. **ops** (the owner, through Claude in Chrome) · `needs-owner` · Done when it is recorded in `docs/operations.md`.
10. Stripe webhook: finish the work before answering, ignore repeated events, fix the trial-ending handler. **eng** · `needs-security` · Done when tests cover a repeat and a failure, and a test-mode event is processed once.
11. One source for plans, limits, prices and trial length. **eng** · `needs-owner` (which values are right), `needs-security` · Done when code, seed data and the pricing page read one source with the values the owner confirmed.
12. Screens use the signed-in organisation, with no fixed defaults. **eng** · `needs-security` · Done when a second test organisation sees only its own people in those screens.
13. Emails carry no single customer's wording. **eng** · `needs-owner` (wording of messages sent to people) · Done when every organisation's emails use the wording the owner approved.
14. The organisations the old code marked canceled: finish checkout or mark exempt. **pm** · `needs-owner` · Done when each is active or exempt.
15. A reactivation can bring back the people switched off with it (issue 204). Built; it waits for the owner's answer on its pictures. **eng** · `needs-security`, `needs-owner` (the pictures).
16. A person's place is kept per organisation (issue 214, done 2027-01-01, pull request 369). **eng** · `needs-security`.
17. An instructor can teach for several organisations, each with its own record (issue 245). **eng** · `needs-security`, `needs-owner` (a change to the production database).
18. Sign-in rules, all in one module (issue 306, `docs/decisions/2026-12-31-sign-in-rules.md`): "Sign out everywhere", then automatic sign-out with its warning. **eng** · `needs-security`, `needs-owner` (the screens) · Done when both are live and the owner has tried them. Both are live: "Sign out everywhere" (pull request 324) and automatic sign-out with its warning (347, and its tests, 353). The owner said the sign-out looks OK (`docs/decisions/2027-01-01-sign-out-looks-ok.md`); the issue closes after his try.
19. Change Password: the link in the mail gets its page (issue 312). **eng** · `needs-security` · Done when a changed password works at the next sign-in.

Also live on 2026-12-31, ahead of their items: one person switched off in one organisation, with a way back (pull request 239); the last admin who is on stays an admin (269); inviting somebody holds nothing while the sign-in service is asked (272). For M4.12 (issue 59): screens use the signed-in organisation (pull request 186), and new records go into the selected sub-organisation (pull request 288, merged 2026-12-31).

Collected, not live: deleting a sub-organisation says everything that is still in it, and two small checks when the place where somebody works changes (pull request 376, two parts).

**M4 is done when** sign-in, roles, permissions and billing are answered by one module, any route can declare a permission, and the owner has logged in after the last merge.

### M5 · One way on the server

Led by the Back-End session.

Items 9, 10 and 11 (issues 151, 152 and 153) have first halves that started before M1 is finished: they touch no sign-in, organisation or route-wrapper code. Item 9's is being built, item 10's is in review (pull request 159), item 11's is live (pull request 156).

Since then, live: one shape for every refusal, the first step of item 10 (pull request 259); one address for help in one constant, part of item 9 (pull request 261, `docs/decisions/2026-12-31-one-support-address.md`); item 7's PDFs made without a browser (pull requests 194 and 219, issue 192). The import of a training plan answers when it is done, keeps to the working hours, goes on after lunch and never overlaps (pull requests 291, 305 and 328, `docs/decisions/2026-12-31-import-goes-on-after-lunch.md`). Fixed values are written once, and a build says which settings are missing (304 and 320, item 9). The sign-in code logs the facts of a failure only (322, item 10).

Live on 2027-01-01: a build on the host stops when a needed setting is missing (333, item 9). Item 10: a failed lookup in the session check answers "try again" (334), one's own account tells "no longer there" from "the service didn't answer" (341), the usage log keeps a short reason for a failure (345), and every screen says why the server refused (352); its second half comes after the agenda's clock (issue 335). The import plans on the project's own clock, can give a project its time zone, and says which one it uses (337, 339, 343). Saving part of a record keeps the rest, for a course (346) and every other route that updates a record (350, issue 344). Copies are whole and answers say what the database holds (365, issue 360).

Collected on 2027-01-01, not live: a course, its instructors and its roles say what they accept (377). The people of a session say what they accept (383). Item 10: a refused change says why, a page that couldn't be loaded can be tried again, and notifications are asked for only while somebody is there (380, two parts). Recorded attendance stays when groups change, when somebody leaves a project or moves to another session (378, 381, 383; `docs/decisions/2027-01-01-recorded-attendance-stays.md`).

1. [P10] The shared route wrapper checks a declared input schema (issue 355, no new package: `docs/decisions/2027-01-01-input-checks-without-a-package.md`). The wrapper takes what a route accepts (357, live). Area by area: a course's modules (370) and its activities, objectives and checklist (373) are live; the course itself (377) and the people of a session (383) are collected. The people of a project are next. It goes before M4.4 on the same wrapper. **eng** · Done when a route with a schema refuses bad input in the one error shape, with tests.
2. Organisation filter and soft delete in one database-client extension, using M4's organisation context, nested reads included. It replaces the old middleware (issue 372; design agreed in two parts: the organisation filter stays in `req.db`, soft delete becomes an extension of the shared client; `docs/decisions/2027-01-01-organisation-filter-and-soft-delete.md`. Whether lists hide deleted records waits for the owner. Piece a, the list of who owns each model, is under way). **eng** · `needs-security` · Done when tests show both apply to nested reads.
3. (split) Move the routes onto it, one area per pull request: the scoped client, an input schema and a declared permission, so each route is touched once. Ultracode on. **eng** · `needs-security` · Done when no route imports the raw database client and the route lint fails on one that does.
4. Background jobs: pick a provider, as a short spike with a time limit the owner sets. **pm** · `needs-owner`, `needs-security` · Done when the decision is in `docs/decisions/`.
5. [P15] Bulk email through the job queue and the provider's batch sending. **eng** · Done when a send larger than one request can hold completes.
6. Imports and calendar sync through the job queue. **eng** · Done when an import survives being polled from a different server instance.
7. PDFs built with the PDF library already installed, or as a job. **eng** · Done when the trainer schedule email always carries its PDF or reports the failure.
8. Scheduled jobs on the host's cron: trial expiry and overdue notices. **eng** · Done when they run on schedule without a user visiting.
9. One checked list of environment variables, and one constants module. **eng** · Done when a missing variable stops the app at start (on a preview) and route literals are gone.
10. One error shape, sent to error tracking from the shared handler; no raw error text to the browser. **eng** · `needs-security` · Done when every route returns the one shape and the lint checks it.
11. Lint in the check: an ESLint setup, and the route lint's warnings as errors. **eng** · Done when the check fails on a route without the wrapper or a schema.

**M5 is done when** no route imports the raw database client and the check blocks a route without input validation.

### M6 · MUI 6, 7 and 9

Led by the Front-End session. Each stage: run the codemods, fix what they miss, check the theme overrides, click through the key screens on a preview.

1. [P11] MUI 6, taking the second Emotion copy along (issue 195, live since 2026-12-31: the date pickers 298, MUI 6 itself 321). **eng** · Done when the build passes and the key-screen list passes on a preview.
2. [P12] MUI 7. **eng** · Same check. Items 2 to 4 are one piece of work, from 6 straight to 9, after Next.js 16 (M8.1).
3. [P13] MUI 9: new Grid sizes, spacing props into `sx`, `slotProps`, the `@mui/lab` replacements. **eng** · Same check.
4. [P14] MUI X to the matching version: one date-picker version, the tree view, the temporary pin dropped. **eng** · Same check, and only one date-picker version installed.

Also in M6 on GitHub: labels readable in light mode (issue 196; the first fixes are live, pull requests 200 and 202).

The owner said on 2026-12-31 that MUI 6 may go live (`docs/decisions/2026-12-31-mui-6-may-go-live.md`), and it is. Label colours are not part of it. A notice stays its full six seconds, and the unused notice package is gone (issue 325, pull request 327).

### M7 · One way to fetch data

Led by the Front-End session, with the Back-End session's report as the brief.

**Note:** M7 started before M6 is finished, for the data part only: narrower reads, paging and one ID type. No screens change in it until M6 is done.

1. Project page: one ID type, narrower cache invalidation (issue 228; steps 1 to 3 are live: one ID type, a change refreshes only its own project, a tab asks again after a minute, pull requests 240, 247 and 253). **eng** · Done when a cold load makes no duplicate project requests and one attendance change refreshes only that project.
2. [P16] Redux Toolkit 2, react-redux 9, redux 5; remove redux-persist, its storage package and the unused query library. Issue 362: under way at Platform, which holds the package slot. **eng** · Done when the build and the key-screen list pass.
3. Courses on RTK Query; its old reducer deleted (issue 255, done 2026-12-31: pull requests 256, 264, 265, 270, 273, 280, 284 and 285). **eng** · Done when courses screens work on a preview and the old reducer is gone.
4. Projects list on RTK Query. **eng** · Same.
5. Admin and organisation screens on RTK Query, no direct fetch calls (issue 293; live: the organisation and its subscription 295, the owner console 313, users and roles 318, other tabs follow a change 309 and 315; sub-organisations 330, my team 338, configuration 349 and 351; a failed answer about the signed-in person is not a sign-out 323 and 336; the header's switcher and feedback 354 and 364. Done 2027-01-01). **eng** · Same.
6. Project page reads RTK Query hooks directly; the copied entity state deleted. **eng** (Fable 5.2) · Same.
7. The commands layer and the event bus deleted. **eng** (Fable 5.2) · Done when neither exists and the project page passes the key-screen list.
8. Agenda: a date window and narrower reads (issue 230; 8a, narrower reads, is live, pull requests 234 and 248. 8b and 8c were measured, nothing built; the advice is to measure again if one project passes about 1,000 events). **eng** · Done when the agenda request is bounded and the page still shows the right events.
9. Training records paginated in the database, not in memory (issue 209; both steps are live, pull requests 229 and 251, and the people filter is narrower, 279. Reading by date was measured and not built: `docs/decisions/2026-12-31-training-report-by-date-not-built.md`). **eng** · Same kind of check.
10. Projects list paginated, with narrower reads (issue 211; the narrower read is live, pull request 213. Paging was measured and waits for a decision). **eng** · Same kind of check.
11. Delete the files no page can reach (issue 252 lists them; look only, deleting is the owner's decision). **eng** · Done when a reachability check finds none and the build passes.
12. Screens that show sample data: hide or build. **pm** · `needs-owner` · Done when the owner's choice is recorded and becomes issues.

Also in M7 on GitHub, found along the way:

- Done: Groups tab, "Manage Group" adds and removes (issue 220); a second edit of an event in a row (232); removing people from a project asks first (237); the course list sends only what the screens show (249); "Duplicate" in a session's menu makes a copy (254); the public pages' header fits a phone (257) and reads in light mode (262); a project shows its real number of days (263); making a project sends one call (274); the timeline's date filters no longer crash (275); the clients page saves people (276); a failed change keeps the project list (281).
- Done: pages with example numbers say so (issue 307, pull request 311, `docs/decisions/2026-12-31-example-numbers-are-labelled.md`).
- Done: the attendance rate counts only people who are marked (issue 326, pull request 332).
- Open: Groups tab, "Individual Progress" always shows 0% (issue 221).

Outside any milestone on GitHub: the front page shows the contact form's answer in the form (issue 289, pull request 290, live). A day is the same day on every clock, in the training report, the training records, the invitations and the trainer schedule (issue 331, pull requests 340, 342 and 348, live; `docs/decisions/2027-01-01-a-project-has-one-clock.md`). The agenda shows and takes hours on the project's clock (issue 335, pull requests 366 and 368, live). Recorded attendance stays when a session's groups change, and "Edit Event" saves the groups only when they were changed (issue 359, pull requests 361 and 371, live).

**M7 is done when** server data is read only through RTK Query hooks.

### M8 · Platform and schema

1. [P17] Next.js 16: the webpack block ported or kept with a flag, outdated settings removed, matching lint and analyzer packages (issue 374; moved up by the owner on 2027-01-01, after M7.2 and before MUI 7 and 9). Then a look at what Next.js can take over, so that heavy packages can go: each replacement its own pull request, and removing things needs the owner's yes. **eng** · Done when production runs 16 and the key-screen list passes.
2. A migration baseline that replays on an empty database, without changing production data. **ops** with eng · `needs-owner` (production database) · Done when migrations replay on an empty copy and production's history matches. Built and collected with M0.4 (pull request 379): the first release records the baseline in one history row; nothing is deleted.
3. [P18] Prisma to the current version. **eng** · Done when the build, tests and key screens pass.
4. Status and type columns as enums. **eng** · `needs-owner` (production database) · Done when the migration runs on a copy, then production.
5. Emails and usernames unique per organisation, not across all; instructors too. **eng** · `needs-owner`, `needs-security` · Done when a second organisation can add a person with the same email.
6. Stored third-party credentials encrypted. **eng** · `needs-owner` (production data), `needs-security` · Done when none are stored in clear and the screens that use them still work.
7. TypeScript in `src/lib` and the new service modules, checked by the check. **eng** · Done when the check type-checks `src/lib`.

**M8 is done when** migrations replay on an empty database and production runs Next.js 16.

### Release · Live payments

Production runs Stripe on test keys. Switching to live keys would make every stored subscription unknown to Stripe. Only if the owner asks for live payments:

1. Confirm what the switch does to stored subscriptions. **ops** (the owner, through Claude in Chrome) · `needs-owner`.
2. Write its own Story. **pm** · `needs-security`, `needs-owner`.

## Parked

From the private backend report, outside its four phases. Not in any epic until the owner says so.

- **Saving logos and pictures** (the owner, 2027-01-01: later, no rush). It needs one setting on the host, `CLOUDFLARE_ACCOUNT_ID`. Nobody asks for it until the owner brings it up.
- The pricing page and the user endpoint stop calling outside providers on every visit.
- Less polling (notifications, agenda, imports).
- Usage counters instead of recounting on every limited route.
- Uploads straight to file storage, not through the app.
- A retention job for the log tables.
- One file-storage module; one date library; no global polyfills.
- Remove the original admin template copy and the old status documents at the repository root.

### AI in EDWIND: the strategy first, then the restructuring

Parked by the owner on 2026-12-31, as one piece for later. Nothing of it is built until the owner takes it out of here. The owner wants to look again at how EDWIND uses AI, more strategically, before anything is repaired or added.

**First, the strategy,** a short proposal the owner decides on. `needs-owner`. It answers:

- Where AI really helps the people who run, give and follow training, and where it doesn't belong.
- Which one or two uses come first, and what each has to do well before it goes live.
- What is part of which plan, what it costs per use, and how that cost is kept in sight.
- Which data may go to an AI service, which provider, and what customers are told.
- What a person always checks before it counts.

**Then, what today's summaries need,** as far as the strategy keeps them:

1. **A summary is a proposal.** The person sees it, changes it and then saves it. What was there before is never lost.
2. **Only real answers count.** An answer the app can't read is shown as a failure, never saved and never counted. The AI service is asked for a fixed shape.
3. **Only what is needed is sent** to the AI service, and the legal texts say what that is. `needs-owner`.
4. **The report's language** is the language of its summary.
5. **The training report's summary is made once,** kept, can be edited, and is made again only when somebody asks. A long training is summarised day by day. It probably needs a place in the database: `needs-owner`.
6. **Every use is counted,** the report's too, so its cost and the plan's daily limit are right. The number of summaries per plan comes from the one source of M4.11.
7. **One place for the AI:** the instructions, tone, language and reading of the answer are each written once, and the model can be changed in one line.
8. **The model:** try the newer one on the same notes, then choose. A higher cost is the owner's decision.

## Where this came from

- The Back-End session's private gap analysis (2026-12-28): its roadmap, first actions, dependencies, cost settings and open questions.
- The Front-End session's MUI assessment (2026-12-28).
- The Tenancy session's findings, and what the owner approved on 2026-12-28.
- The main session's checks of the repository, the host and the database on 2026-12-28.
