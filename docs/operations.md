# Operations

What lives where and is deployed where, and the steps for each service. Kept by ops.

First filled by the main session at the GOMAD install (2026-12-28). "Not recorded" means nobody has written it down yet.

## Code

- **Repository:** `edwinder237/edwind_24` on GitHub. Public. On 2026-12-28 the owner decided it stays public for now.
- **Default branch:** `main`. It is not protected.
- **Other branches:** `dev` and `dev_serve` (from before this install), and the host bot's branch behind pull request 1.
- **How code goes in:** pull requests, merged by the main session. See `docs/decisions/`.

## Deploys

- **Where:** Vercel, project `edbahn`, connected to the repository.
- **Production:** built from every push to `main`. A merge is a deploy.
- **Pull requests and other branches:** no deployment at all. `vercel.json` sets `"git": {"deploymentEnabled": {"main": true, "**": false}}`: a push to any branch other than `main` creates no deployment, so no build minutes (since 2027-01-01). The host reads this from the pushed branch's own `vercel.json`, so it works for a branch once that branch has the line. Per the host's docs, "if a branch matches multiple rules and at least one rule is `true`, a deployment will occur", so `main` still deploys. The "Ignored Build Step" still skips everything except production, for any deployment that does start.
- **Documents-only merges:** not built (set by ops on 2026-12-29, M0.9). When every file a merge changes is a `.md` file or sits in `docs/`, `gomad/` or `.claude/`, the host skips the build and production keeps running the code it has. The next code merge builds everything since. When in doubt (no earlier deployment to compare with, or more than 10 commits since it) the host builds. A redeploy of the commit that is already live always builds (since 2026-12-30), so a changed environment variable reaches production by redeploying the deployment marked Current. Never redeploy a Canceled deployment: it is skipped again.
- **The Ignored Build Step setting** (set by ops on 2026-12-30):
  `[ "$VERCEL_ENV" != production ] && exit 0; [ "$VERCEL_GIT_PREVIOUS_SHA" = "$(git rev-parse HEAD)" ] && exit 1; git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . ':(exclude)*.md' ':(exclude)docs/' ':(exclude)gomad/' ':(exclude).claude/'`
  Exit 0 skips the build; anything else builds. To undo, set it back to the 2026-12-29 setting, which skipped redeploys too:
  `[ "$VERCEL_ENV" != production ] && exit 0; git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . ':(exclude)*.md' ':(exclude)docs/' ':(exclude)gomad/' ':(exclude).claude/'`
  or to the setting from before 2026-12-29, which built every production deployment:
  `if [ "$VERCEL_ENV" == "production" ]; then exit 1; else exit 0; fi`
- **Install and build:** `pnpm install`, then `pnpm build` (which runs `prisma generate && next build --turbopack && node scripts/check-functions.js`).
- **Bundler, and the way back:** production builds with Turbopack (since pull request "faster build", issue 374). If a build fails on the host for a reason that doesn't show up locally, go back to webpack in the same hour: in `package.json`, change `--turbopack` to `--webpack` in the `build` script, one word, and merge. Everything webpack needs is still in `next.config.js` (its `webpack` block, the PDF worker's chunk name and the route's file list), so nothing else changes. The settings check runs with either.
- **Functions check:** `scripts/check-functions.js`, the build's last step (so in the pull-request check and on the host). The host packs each function from the file list the build writes next to it; a file left out passes the build and fails only on the live site. It stops the build when the database client or engine is missing from a few functions, when the trainer-schedule function lacks the PDF worker or its fonts, or when any function holds a source map. What is live stays live. Works with either bundler. To check another function, add it to `FUNCTIONS` in the script.
- **Settings check:** `scripts/check-settings.js`, run by `next.config.js` when a production build starts on the host (either bundler), before anything is bundled. It can also be run on its own as the first step of the host's build: `node scripts/check-settings.js` (exit 1 names the missing setting).
- **Settings:** the production build writes which settings are missing, by name only, on a line that starts with `Settings:`. When one is missing that the app can't work without (`needed: 'always'` in `src/lib/environment.js`), the build stops: what is live stays live. Set it on the host, then redeploy. A setting that only a part of the app needs never stops a build.
- **`SESSION_SECRET`:** the setting and the version that reads it can arrive in either order; nothing changes until both are live. The first deploy with both asks everybody to sign in once more, and a page that was open can lose typed text: choose a quiet hour.
- **Afterwards,** taking the setting out, changing it, or rolling back to a version from before it does the same once more. The log says which keys are in use, on a line that starts with `[session]`.
- **Coming back after a rollback:** give `SESSION_SECRET` a new value first, so that no sign-in from before the rollback counts. With the same value one counts again for as long as it would have: 8 hours from when it was last used (30 minutes with the strict times), and never more than 7 days from when it began.
- **Node:** 26. `package.json` (`engines`), `.nvmrc` and the host's project setting all say 26 (the host set by ops on 2026-12-30, M0.6). When `engines` and the host disagree, `engines` wins and the build log warns; the build log is where to check what a build really used.
- **Watching a deploy:** the host's runtime-log API streams the logs of one deployment, with no history and in slices of at most 5 minutes. To watch production, follow the deployment the domain serves (`GET /v13/deployments/edbahn.app`) and switch when it changes. A fixed deployment id goes quiet as soon as the next merge goes live. These lines carry the app's own messages, not each request's status code.
- **Rolling back:** see "Rolling back production" below.

## Releasing the collected work

Reviewed work is collected on one branch and goes live as one release, with the owner's yes (`docs/decisions/2027-01-01-changes-go-live-in-one-release.md`). The release is one merge of that branch into `main`, which is the production deploy. This is the order for the first collected release, the one that brings the migration build step. Names only here, never a value.

### Before the merge

1. **The owner's two settings, in one visit** (the owner, on the host: project `edbahn`, Settings, Environment Variables, **Production only**). Each gets its copy in 1Password in the same step.
   - `DIRECT_URL`: the database's direct address (at Neon: Connect, the production branch, connection pooling off). Marked Sensitive.
   - `CLOUDFLARE_ACCOUNT_ID`: the storage account, so that logos and pictures can be saved (plan item 29).
   - **No redeploy:** the release's own build reads both. Then ops checks by API that both names are listed for Production, reading names only.
2. **The check is green** on the collected branch's head (`pr-check`, Node 26), and the main session has the owner's yes for this release.
3. **The restore point** (ops, by API, just before the merge): a branch of production with no compute, `restore-before-release-<yyyymmdd>`. See "Before a release with migrations".

### The merge and the build

4. **The merge** (the main session): the collected branch's pull request into `main`. One production build, about 6¢.
5. **What the build log must show** (ops reads it and sends the `[migrate]` lines to the main session), in this order:
   - `[migrate] before: {...}` with `"historyTable":true` and `"baselineRecorded":false`
   - `[migrate] structure equals prisma/schema.prisma (0 differences): recording the baseline in the history (one row)`
   - `[migrate] record the baseline: ok (20261231000000_baseline)`
   - `[migrate] after: {...}` with `"baselineRecorded":true`, exactly one more history row than before, and the same `countsFingerprint`
   - `[migrate] structure matches prisma/schema.prisma: yes`
   - then the usual build, and the deployment is Ready.
   A `[migrate] skipped: ...` line is not a failure: nothing was written, the release goes out without the baseline, and ops tells the main session why.

### The two signs that it's fine

- **The log:** the baseline is recorded (one row, counts unchanged) and the structure matches.
- **The site:** the domain serves the new deployment (`GET /v13/deployments/edbahn.app` shows the release's commit, Ready), and the owner signs in and opens a project. ops watches the runtime log for the first 5 minutes for new errors.

### The five-minute plan

- **The build stops** (`[migrate] STOP`, or any build error): nothing to undo. A failed build never replaces what is live. ops sends the line to the main session within 5 minutes, and the main session tells the owner. "could not read the database" means `DIRECT_URL` is wrong: the owner corrects it. "recorded as unfinished" or "a migration failed": see "When a build stops"; nothing in the history is touched without the owner. The release goes again only on the main session's word.
- **Live but broken:** Instant Rollback to the last good deployment (see "Rolling back production"): seconds, no rebuild. The baseline row stays, and the old code never reads the history, so it is harmless.
- **Data looks wrong:** the restore point holds the data from just before the merge. Restoring overwrites production, so that is the owner's decision.

## Rolling back production

Use it when a merge broke production and the fix is not minutes away. It takes seconds and rebuilds nothing.

On 2026-12-29 ops confirmed through the host's API that earlier production deployments can be rolled back to: each is listed as a rollback candidate. On the Pro plan, any deployment that was once live in production qualifies.

1. **Find the last good deployment.** On the host: project `edbahn`, Deployments, filter Production. It is the newest one marked Ready from before the bad merge. By API: `GET /v6/deployments?projectId=<project>&target=production`, the newest with `readyState: READY` and `isRollbackCandidate: true` from before the bad one.
2. **Roll back.** On the host: the production tile, Instant Rollback, choose that deployment. By API: `POST /v1/projects/<project>/rollback/<deployment>`.
3. **Check.** Open the site, sign in, open a project.
4. **Know what stays rolled back.** After a rollback the host stops putting new merges live on its own: a merge to `main` still builds, but production keeps the rolled-back version.
5. **Go forward again.** Merge the fix, wait for its build, then promote that deployment. On the host: Manage on the production tile, then promote. By API: `POST /v10/projects/<project>/promote/<deployment>`. CLI: `vercel promote <deployment>`. Promoting puts merges back to going live on their own.

What a rollback does not undo:

- **Database changes.** The old code runs against today's database. That is why schema changes stay additive (see "Database").
- **Environment variables.** They keep their current values.
- **Outside services** (sign-in, payments, email, files). Anything they did stays done.

Who does it: ops by API when the main session asks, or the owner on the host's website. The main session tells the owner either way.

## Scheduled jobs

- **Where they are defined:** `vercel.json`, under `schedules`. That's the host's newer "Schedules" feature, in Beta on all plans. Don't also use the older `crons` key for the same route: it would run twice.
- **`signup-limits`** (added by #187, live since 2026-12-31): a POST to `/api/signup/clean-up` at minute 17 of every eighth hour, UTC (00:17, 08:17 and 16:17). It clears old sign-up attempt counts, so the sign-up limits keep working.
- **Where they run:** schedules from `vercel.json` start active in production. On preview branches they start inactive.
- **Cost:** no separate fee. Each run is a normal function call, billed like any other.
- **Seeing the runs:** on the host, Observability, then Schedules, which shows each schedule's run history. CLI: `vercel schedules executions list signup-limits --since 7d` (add `--json` for the time and status of each run). A run is shown as `succeeded` or `failed`, without the HTTP status code. The host has no REST endpoint for this history. They are not listed in the project's older cron-jobs field.
- **Switching one off:** on the host, Observability, then Schedules, then the menu next to "Run Schedule", then Disable. Undo it the same way. CLI: `vercel schedules disable signup-limits`. Removing it from `vercel.json` also works, from the next production build. The older "Disable Cron Jobs" button does not affect schedules.

## Database

- **Where:** Neon, project `edwind-24`, PostgreSQL 16.
- **Schema:** `prisma/schema.prisma`.
- **How schema changes reach production:** see "Changing the production schema" below.
- **Backups and restore:** the provider keeps one day of history on this plan (its API says 1 day). Before each schema change ops also makes a restore point (step 2 below). No other backup is recorded.

## Changing the production schema

The owner chose this method on 2027-01-01 (M0.4, M8.2; Refs #13). Schema changes go out with a release, applied by the host's own build just before the new version goes live.

### The pieces

- **The baseline.** `prisma/migrations/20261231000000_baseline` is made from `prisma/schema.prisma`, replays on an empty database and matches production's structure exactly (checked on a throwaway copy, structure only, 2027-01-01). It replaces the three older migration folders **in the repository only**: nothing in the database was deleted or changed. Their SQL stays readable in git: `git show 18cc2cd:prisma/migrations/0_baseline/migration.sql`, and `313e24a` for `20260411144026_add_performance_indexes` and `manual_add_soft_delete_fields`.
- **The build.** `vercel.json` sets `"buildCommand": "bash scripts/vercel-build.sh"`, which overrides the dashboard's Build Command. Without `DIRECT_URL`, or outside production, it prints `[migrate] skipped` and runs `pnpm build` as before.
  - With `DIRECT_URL` (the database's direct, unpooled address; production only; Sensitive; the owner sets it) it first prints counts: the history, pending migrations, tables and row estimates from the statistics. It reads no table's rows. The log shows only its own `[migrate]` lines, Prisma's P-codes and the names of folders that exist in `prisma/migrations`, never Prisma's output, which can name the database's host, port, database or role, or quote a value from a table. With no history table it creates none: it skips and asks.
  - Then it applies this release's migrations and prints the counts again, plus whether the structure matches the schema file.
- **The first release with `DIRECT_URL`** records the baseline in the history: ONE row in `_prisma_migrations`, written only after a structure check shows 0 differences and no history entry is unfinished. Otherwise it writes nothing, says why, and the release still goes out. A release that carries other migrations before the baseline is recorded stops instead: the baseline goes out alone first.
- **The pull-request check** replays every migration on an empty PostgreSQL and fails if the result differs from the schema file (`scripts/check-migrations.sh replay`). It also fails a migration that does more than add, unless the file says who allowed it (`scripts/check-migrations-additive.mjs`).

### Rules for a migration

- **Only add:** new tables, new columns that may be empty or have a default that is one plain value (not a function, an expression or a SERIAL), new indexes. The live version keeps running while the migration applies. Anything else needs `-- not-additive: allowed by <who> for <its folder name>, <why>` in the file, agreed first. The line counts only for the migration it names, so a copied file doesn't carry the permission.
- **Start with `SET lock_timeout = '5s';`** when it changes an existing table. A busy table otherwise makes the change wait, and users' queries queue behind it. With the limit, the change gives up, the build stops and nothing changes.
- **An index on an existing, busy table:** `CREATE INDEX CONCURRENTLY`, alone in its own migration file. Prisma cannot run it next to anything else.
- **Keep migrations small.** If the host stops a build at its time limit, the database can still finish the statement on its own, while the history records it as unfinished.
- **Never edit an applied migration.** Undo with a new migration in a later release.

### When a build stops

The current version stays live. The build log says why.

- **"an earlier one is recorded as unfinished":** look at the structure first. If the change is in the database, run `prisma migrate resolve --applied <name>`; if not, `prisma migrate resolve --rolled-back <name>`. Both change the history row, so they go to the owner first through the main session. Then release again.
- **"another build is migrating":** it waits and tries again, three times.

### Before a release with migrations

ops makes a restore point: a branch of production with no compute, named `restore-before-release-<yyyymmdd>`. It's free on this plan and uses 1 of the 10 branch slots. After 7 days ops asks the owner, through the main session, to delete it: deleting is his decision. Restoring from it overwrites production, so that is the owner's decision too.

## Checks

- **Before code goes in:** the pull-request check `pr-check` (`.github/workflows/pr-check.yml`): frozen install, full build, API route lint, unit tests, then the two migration checks (replay on an empty database, only add). It uses no secrets.
- **By hand, for a change to the look or to a design package:** a picture of every key screen, before and after, in light and dark mode, wide and on a phone, then a list of what changed. It uses made-up data and a made-up person, on this machine only: it refuses a database elsewhere. It needs a local PostgreSQL server and Playwright, which cloud sessions have. It is not part of `pr-check`.

  ```bash
  export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres   # a server on this machine
  node tests/pictures/data.mjs                                             # once: makes the database "edwind_pictures"
  node tests/pictures/take.mjs before --app ../main-copy                   # another copy of the app, installed and built
  node tests/pictures/take.mjs after                                       # this copy, built
  node tests/pictures/compare.mjs before after
  ```

  Each set takes about 3 minutes and works on a copy of the data, removed at the end. Compare only sets made from the same data: made again, some rows come in another order. The same build twice is not always equal to the pixel: the landing page moves by itself, and the letters on the project cards can be drawn a hair differently ("0 changes, 0 elements moved"). If another screen differs for no reason, take it again with `--only <screen>`. The screens are listed in `tests/pictures/screens.mjs`.
- **By hand, for a change to how a route reads:** the time of 47 reading routes on a big made-up database: 300 organizations, a project of 400 people and 300 sessions, 800,000 attendances. It works only in a database on this machine whose name begins with `timing`, fills only an empty one (an address on this machine can be a tunnel to another server), the database refuses a write while it runs, and it is not part of `pr-check`.

  ```bash
  createdb -h 127.0.0.1 -U postgres timing                                 # an empty database on this machine
  export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/timing
  node tests/timing/data.mjs                                               # once: fills it, 800 MB, in a minute
  node tests/timing/take.mjs before --app ../main-copy                     # another copy of the app, installed
  node tests/timing/take.mjs after                                         # this copy; --only projects/ for a part
  node tests/timing/compare.mjs before after
  ```

  Each request runs 12 times on one connection, and the first times and the later ones are shown apart: from the 6th time on PostgreSQL may use one general plan for every value (`docs/lessons.md`, 2027-01-01). A set takes about a minute and a half. Nothing else should run meanwhile; the same code twice then shows "0 to look at". A new route goes into `tests/timing/requests.mjs`.

## Working on it locally

- **The whole app on this computer, with made-up data and no sign-in service:** `npm run local` (after `pnpm install`; it makes the database client itself, which pnpm 10 leaves out). It needs Docker Desktop running: the database is PostgreSQL 16 from `scripts/local/compose.yml`, on 127.0.0.1:5433 only, its data in the Docker volume `edwind-local_data`, with a made-up password written in `compose.yml` (it answers nobody but this computer). The first run makes the picture check's made-up data (`tests/pictures/data.mjs`, about a minute) and a copy named `edwind_local`, which keeps what you do; `npm run local -- --fresh` makes that copy again. When the kept data was made by another version of the made-up data, the script says so and stops; it never makes it again by itself. When the app is ready on http://127.0.0.1:8081, type **http://127.0.0.1:8082** into the browser: it signs in the made-up person (an admin who may open the owner console) and opens the projects. Stop it with Ctrl+C; `docker compose -f scripts/local/compose.yml down` stops the database and keeps its data (the compose project is `edwind-local`, service `db`, as in the owner's first set-up, so it takes that container's place).
  - The sign-in door is http://127.0.0.1:8082 only: through `localhost` the cookies would belong to another host name, so it says to type 127.0.0.1 instead.
  - If the computer stopped the dev server hard and the next start says "Another next dev server is already running", delete `.next/dev/lock` (the script doesn't do it by itself).
  - Nothing of it is in the app: the dev server is loaded with the picture check's stand-in for the sign-in service, which refuses production and any database that isn't on this computer and keeps the app from reaching outside services. The sign-in "door" on port 8082 answers only an address typed by hand (Host checked, `Sec-Fetch-Site: none`). No value in it is a real key. Without Docker: `LOCAL_DATABASE_SERVER=postgresql://<user>@127.0.0.1:<port>/postgres npm run local`.
- `pnpm install`, then the dev server on port 8081 (`npm run dev`).
- Environment variables: their names are in `docs/keys.md`. Values never go in the repository.
