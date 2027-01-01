# Schema changes reach production with a release

- **Date:** 2027-01-01
- **Status:** decided by the owner, in the main session (M0.4, issue 13, and M8.2).

## The decision

1. New fields are added to the production database automatically, by the production build, just before a new version goes live.
2. Only adding. Anything else (changing, renaming or removing a field or a table) needs the owner's own permission, each time.
3. If the change fails, the build stops and the version that is live now stays live.
4. One row may be written in the migration history, to record where the database stands. Nothing is deleted.
5. It costs nothing extra.

How it works, the rules for a migration and what to do when a build stops are in `docs/operations.md`, "Changing the production schema". They are not repeated here.

## Why

- Changes go live in one release (`docs/decisions/2027-01-01-changes-go-live-in-one-release.md`). A new field has to be in the database when the code that uses it goes live, not later by hand.
- Adding leaves the live version running while the change is applied. A failed change leaves the site as it was.
