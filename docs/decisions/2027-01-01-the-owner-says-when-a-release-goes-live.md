# The owner says when a release goes live

- **Date:** 2027-01-01
- **Decided by:** the owner

## Decision

- Work stays local and on branches. Nothing goes to the host unless the owner asks for it.
- The owner asked for the first collected release the same day (pull request 415). The later ones wait for a request of their own.
- Saving logos and pictures, which needs one more setting on the host, is parked for later in the plan.

## Why

Every merge into `main` is a paid production build. The app now runs on the owner's own computer, so changes can be tried there first.

## What follows

- The newest finished work is on one branch that always starts and works. The owner pulls it and runs `npm run local`.
- The main session says what is ready and when waiting has a cost, such as a limit that comes near. It doesn't keep asking for a release.
