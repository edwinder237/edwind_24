# Next.js 16 before MUI 7 and 9

- **Date:** 2027-01-01
- **Status:** decided by the owner, in the main session: "I think we need to upgrade next before MUI".

## The decision

1. The order: Redux Toolkit 2 (M7.2, issue 362), then Next.js 16 (M8.1, issue 374), then MUI 7 and 9 (M6.2 to M6.4) as one piece of work, from 6 straight to 9. How that last piece is split is the main session's choice.
2. After Next.js 16, a look at what Next.js can take over, so that heavy packages can go. Each replacement is its own pull request. Removing anything needs the owner's yes.

## Why

- Next.js 15 is at the end of its security patches: two years after its first release, in October 2024. The plan already said that 16 moves up then.
- MUI doesn't need a newer Next.js: it only asks for a React version, and ours is fine. With Next.js first, MUI is upgraded once, on the version it will run on.
- With what Next.js offers now, some heavy packages can go, and the app is lighter.
