# EDWIND follows GOMAD v3.1, as a light install

- **Date:** 2026-12-28
- **Decided by:** the owner, in the main session ("Install GOMAD light").
- **In effect:** once this install is merged into `main`.

## The decision

EDWIND is run with GOMAD v3.1, with only the parts it needs today switched on.

| Part | On | Off for now |
| --- | --- | --- |
| Roles | Main, pm, eng, ops. security reviews when its gate is set | design, marketing, legal, finance, dashboard, advisor |
| Gates | `needs-security`, `needs-owner` | `needs-design`, `needs-marketing`, `needs-legal`, `needs-finance` |
| Phases | Build, Launch, Learn | Discover, Define, Design |

A trigger for a gate that is off becomes `needs-owner`, so the owner decides whether to switch that role on. Nothing in GOMAD's own text is edited: the differences live in `CLAUDE.md`.

## Why

- The app is live, and changes reached production with no check, no protected `main`, no tests and no written plan.
- The work ahead is large and risky: a UI library upgrade in stages and backend changes, on an app that handles sign-in and subscriptions.
- A main session with working sessions was already in place the same day.
- The full team (eleven roles) would cost more Claude usage than the work needs now. The product exists, so the early phases have nothing to do.

## What else was considered

- **Full GOMAD.** Rejected for now: too many sessions for maintenance work.
- **No framework.** Rejected: the same day, a fix was merged, the production deploy failed on install, and a second fix was needed.

## Known gaps in this install

- **GOMAD had never been installed on an existing live app.** Gaps found here are proposed to GOMAD as lessons.
- **No tool limits in the agent files.** GOMAD's template asks for a `tools:` line per role. It was left out: such a list may cut a role off from the connectors it needs, and that could not be confirmed either way. Written rules cover the roles until it is tested.
- **GOMAD's pm template lists no `needs-security` gate**, although v3.1 added it. This project's pm file names it.
- **One cloud environment per project** is GOMAD's rule. EDWIND's sessions don't have their own yet.
