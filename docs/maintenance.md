# Maintenance

Upkeep on a schedule. Kept by ops; the main session raises what's due.

| What | Who | When | Last done |
| --- | --- | --- | --- |
| Key renewals | ops | By the dates in `keys.md` (none recorded yet) | |
| Alerts check | ops | Monthly, once alerts exist (none recorded at install) | |
| Cost reading | Off until finance is switched on | | |
| Read the host's log for lines that begin with `req.db leaves out`: how many links a filtered list leaves out, by kind. Tell the main session what they say. Then eng takes the counting out (`countLeftOut` in `src/lib/api/scopedDb.js`, `leftOutBy` in `src/lib/prisma/ownRecords.js`) | ops | Once, a week after the release that brings `req.db` is live | |
| Lessons review | pm, with the owner | Monthly | |
| GOMAD version check | pm | On each new GOMAD version | 2026-12-28 (v3.1 installed) |
