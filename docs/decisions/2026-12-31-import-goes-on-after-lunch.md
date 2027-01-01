# An imported course goes on after lunch

- **Date:** 2026-12-31
- **Status:** decided by the owner, in the main session.

## The decision

1. An import may interrupt a course at lunch and at the end of the day. That is the standard. It is live (pull request 328).
2. Each course gets two settings: whether it may be interrupted or stays in one block, and whether its hours are fixed (compliance: every minute is delivered) or may go down to a minimum.

The two settings need two new fields on courses. That is a change to the production database, so it waits for the owner's yes to exactly that.

The main session set two details: no part of an interrupted course is shorter than 15 minutes, and only lunch and the end of the day interrupt it.

## Why

- Courses that are kept whole leave empty half days, and some never fit.
- Some training has to last its full hours by rule, other training doesn't.
