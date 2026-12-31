# Status

Kept by pm. Last updated 2026-12-31.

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

## In progress

- Issue 180: counting sign-up attempts for 24 hours, and a sign-up that can go on after a step failed (`docs/decisions/2026-12-31-sign-up-confirms-the-email.md`).
- M1.12: one unused route is left. Deleting it is the owner's decision.
- M1.7, one key per job, is built and tested on the branch `claude/session-keys`, without a pull request. It waits for the owner: one new setting on the host first, then the merge, then everyone signs in once more.

## Next

- The rest of wave 1 in `docs/plan.md`: M0 (a protected `main`, M0.2, is still open), M1 and M2.

## Blocked

Nothing.

## Waiting on the owner

Questions for the owner are the open issues labelled `needs-owner`. New sign-ups are paused, by the owner's choice.

1. Look at two settings of the sign-in service, then try one sign-up, before sign-ups open again.
2. The rest is in "Waiting on the owner" in `docs/plan.md`.
3. Finish checkout for the organisations the old code had marked canceled. Their names are not written here: the repository is public.
