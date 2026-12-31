# A new customer confirms their email with a code, and sign-up attempts are counted for 24 hours

- **Date:** 2026-12-31
- **Status:** decided by the owner, in the main session.

## The decision

1. New customers confirm their email address with a code when they sign up. The sign-in service sends it.
2. EDWIND counts sign-up attempts, to stop abuse. It keeps a scrambled version of the email address and of the internet address (IP), never the real ones, and deletes those rows after 24 hours. Nothing else is deleted, and nothing else is done with them.

New sign-ups stay paused until both are live and the owner has tried a sign-up. Opening them again is a decision of its own.

## Why

- An organisation belongs to somebody whose email address is proven.
- The sign-up is open to everybody and sends email, so it needs a limit of its own.

## Not chosen

- An outside service for the limits: one more provider with access to visitors' data.
