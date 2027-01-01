# Changes are collected and go live in one release

- **Date:** 2027-01-01
- **Status:** decided by the owner, in the main session: no more releases all day long, because of the bill. "Do a push to Vercel eventually once we're ready."

## The decision

1. Nothing merges into `main` by itself any more, documents included. Every merge can be a paid production build.
2. Reviewed work is collected on one branch, `claude/modest-brown-yqaulw`. The tests and the full build run there, in the session's own container, not on the host.
3. A release is one pull request from that branch into `main`. The main session asks the owner before each one.
4. Something urgent (the site is down, a security hole, data being lost) is no exception to asking. It only makes the question come at once.
5. New work starts from the collecting branch, so that the pieces fit together.

## Why

- On 2026-12-31 there were 129 merges into `main`.
- One build for thirty changes costs about the same as one build for one change.

This replaces "one change live at a time". How code is reviewed doesn't change.
