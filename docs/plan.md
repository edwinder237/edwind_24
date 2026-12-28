# Plan

The source of truth for progress. Sessions read it before answering anything about progress. Kept by pm.

**This plan is a draft. It is not approved.** The main session wrote it at the GOMAD install (2026-12-28) from what was found that day. pm completes it once the backend report is in, the owner approves it, and only then are issues created. Until then nothing below is decided, and there is no progress to count.

## Story (proposed)

- **Problem:** EDWIND is live, but every change goes straight to production with nothing checking it first, its core libraries are years behind, and the backend has gaps that haven't been mapped yet.
- **For:** the owner, and the organisations that run their training on EDWIND.
- **Done when:** no change reaches production unchecked, the UI library is on a supported version, and the recommendations the owner accepts from the backend report are built.

## Milestones (proposed)

| Stage | What it is | Candidate issues | Status |
| --- | --- | --- | --- |
| M0 | Foundation: the safety net | See below | Not started |
| M1 | Subscription loose ends | See below | Not started |
| M2 | MUI step 1 | Bump MUI to 5.18 and remove `@mui/x-date-pickers-pro` | Not started. Waiting on the owner's go |
| M3 | MUI 6, then 7, then 9 | One pull request per version, with the codemods and a check of the key screens each time | Not started |
| M4 | Backend | From the backend report (Redux, the Next.js version, services, cost). Not in yet | Not started |
| Release | Payments go live | Only if the owner asks for it. See below | Not started |

### M0 candidates

1. **A check on every pull request:** the frozen install, the full build and `scripts/lint-api-routes.sh`. Today nothing runs before a merge, and the host builds nothing for pull requests.
2. **Protect `main`:** no direct pushes, the check must pass.
3. **Pin the Node version.** `package.json` allows any version from 20 up, while the host's setting says 24.
4. **A first set of tests** for sign-in, checkout and one project page. There are none today.
5. **Labels in GitHub** for the roles and the two gates.
6. **Pull request 1** (from the host's bot, December 2025) sets Next.js to 15.3.8. `main` is already on 15.3.8, so it looks redundant: confirm, then close it.
7. **Builds for changes that touch only documents:** every merge triggers a production build, even one that changes no code.

### M1 candidates

1. A way out of the "subscription inactive" page other than logging out.
2. `src/pages/api/images/test-setup.js` imports `aws-sdk`, which isn't installed. It only warns at build today.
3. Confirm the lockout fix by logging in. The deploy is confirmed; the behaviour isn't.

### Known, for M4 (pm merges these with the backend report)

- The app runs in the host's Washington, D.C. region and the database in Ohio, so every query crosses regions.
- `scripts/lint-api-routes.sh` passes with 0 errors and 245 warnings: API routes that import the raw database client next to `createHandler`.
- The lint script is described as running in CI. There is no CI.
- All 35 environment variables are set for production, preview and development alike. GOMAD's rule is production only by default.

### Release: payments go live

Reported on 2026-12-28 by the session that fixed the lockout: production runs Stripe on test keys, and a switch to live keys would make every stored subscription ID unknown to Stripe. ops confirms this first. If the owner wants live payments, it gets its own Story and the `needs-security` gate.

## Where these came from

- The session that fixed the subscription lockout (pull requests 3 and 4).
- The session that assessed the MUI upgrade.
- The main session's own checks of the repository, the host and the database on 2026-12-28.
