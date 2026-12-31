# The training report's records by date: measured, not built

- **Date:** 2026-12-31
- **Status:** decided by the main session, within the approved plan (M7.9, issue 209).

## The decision

No separate faster way to read the training report's records by date is built now.

## Why

- Measured on made-up data with 250,000 records: a page of the report takes about 0.17 seconds today. The faster way would save about 0.05 seconds on the first page. It is fast enough as it is.
- A second way to read the same records is more code to keep correct, for no gain a person would notice.

## When to look again

If a report by date for a real organisation becomes noticeably slow.
