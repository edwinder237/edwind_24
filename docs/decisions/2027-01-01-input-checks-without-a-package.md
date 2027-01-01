# Input checks on the shared route wrapper, without a new package

- **Date:** 2027-01-01
- **Status:** decided by the main session, within the approved plan (M5.1, issue 355).

## The decision

The shared route wrapper checks what a request sends, with no new package.

- Each route declares the fields it accepts.
- A field the route doesn't declare is dropped.
- A field that isn't sent stays as it is in the record. A field sent empty is emptied.

It goes in before the permission option (M4.4), on the same wrapper.

## Why

- A package is one more dependency to keep patched, for checks the routes can declare themselves.
- "Not sent stays" makes the rule of issue 344 general: a form that sends part of a record never empties the rest.
- M4.4 waits for the owner's role table, so the input checks can go first without touching the wrapper twice at once.
