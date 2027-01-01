# The organisation filter and soft delete, in two parts

- **Date:** 2027-01-01
- **Status:** decided by the main session, within the approved plan (M5.2, issue 372). Technical.

## The decision

- **The organisation filter** stays in `req.db`, which passes a transaction's own client on.
- **Soft delete** becomes an extension of the shared database client. The old middleware goes.
- One list says for each model who owns it. A model that isn't on it fails a test.
- What can't be filtered safely is refused, not guessed.
- One pull request per piece: (a) the list, and `req.db` for models that belong through a parent; (b) the soft delete extension, same behaviour as now; (c) nested lists and counts; (d) the other areas, together with M5.3 and the input checks, so each route is touched once.

No database change and no new package.

## Not decided

Whether nested lists and counts hide deleted records (piece c). People would see it, so it waits for the owner.

## Why

- Each rule in one place, for nested reads too, instead of in every route.
- Two mechanisms for two different jobs: the filter needs the request's organisation, soft delete does not.
