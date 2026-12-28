# Code goes in by pull request

- **Date:** 2026-12-28
- **Status:** proposed by the main session with the GOMAD install. The owner confirms it by approving the install, or changes it.

## The decision

Every change is a pull request that references its issue. The main session reviews it and merges it. Nobody pushes to `main` directly.

## Why

- It is already how changes went in on 2026-12-28.
- A pull request keeps the review, the check and the record in one place.
- The host builds nothing for pull requests here, so they cost nothing in hosting.
- A merge into `main` is a production deploy, so the merge is the one step worth guarding.

## What else was considered

- **Reviewed pushes to `main`.** GOMAD offers them to avoid preview deployments. This project has none to avoid.

## What it needs

A check on every pull request and a protected `main`. Neither exists yet: both are in M0 of `docs/plan.md`. Until then the main session runs the frozen install, the full build and the API route lint on the branch before merging.
