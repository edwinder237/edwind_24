# A project's days and hours are on the project's own clock

- **Date:** 2027-01-01
- **Status:** a working rule of the main session, within the approved plan.

## The decision

1. The days and hours of a project are the project's own, in its time zone. One clock counts them: `src/lib/projects/projectClock.js`. Never the clock of the server or of the browser.
2. A day is saved as a plain day, without a time. A day nobody changed goes back exactly as it was saved.
3. A project without a time zone shows the clock of whoever looks, and the screen says so.

## Why

- Sessions ended up on the day before or after, and hours shifted, when the server, the browser and the project were in different time zones (issues 331 and 335; pull requests 337, 339, 340, 342, 343 and 348).
- One clock in one place keeps the agenda, the report, the invitations, the trainer schedule and the import on the same day and hour.
