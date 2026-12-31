# A new customer confirms their email with a code, and sign-up attempts are counted for 24 hours

- **Date:** 2026-12-31
- **Status:** decided by the owner, in the main session.

## The decision

1. New customers confirm their email address with a code when they sign up. The sign-in service sends it. (Corrected below: EDWIND sends it.)
2. EDWIND counts sign-up attempts, to stop abuse. It keeps a scrambled version of the email address and of the internet address (IP), never the real ones, and deletes those rows after 24 hours. Nothing else is deleted, and nothing else is done with them.

New sign-ups stay paused until both are live and the owner has tried a sign-up. Opening them again is a decision of its own.

## Why

- An organisation belongs to somebody whose email address is proven.
- The sign-up is open to everybody and sends email, so it needs a limit of its own.

## Not chosen

- An outside service for the limits: one more provider with access to visitors' data.

## Corrections

- **2026-12-31:** EDWIND sends the code itself, by its own email, not the sign-in service (pull request 215). The counting rows are removed within 24 hours, not exactly at 24 hours. The database provider keeps about one day of history, so a removed row can stay in that history for about one more day.
