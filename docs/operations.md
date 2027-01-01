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
- **Install and build:** `pnpm install`, then `pnpm build` (which runs `prisma generate && next build`).
- **Settings:** the production build writes which settings are missing, by name only, on a line that starts with `Settings:`. When one is missing that the app can't work without (`needed: 'always'` in `src/lib/environment.js`), the build stops: what is live stays live. Set it on the host, then redeploy. A setting that only a part of the app needs never stops a build.
- **Node:** 26. `package.json` (`engines`), `.nvmrc` and the host's project setting all say 26 (the host set by ops on 2026-12-30, M0.6). When `engines` and the host disagree, `engines` wins and the build log warns; the build log is where to check what a build really used.
- **Watching a deploy:** the host's runtime-log API streams the logs of one deployment, with no history and in slices of at most 5 minutes. To watch production, follow the deployment the domain serves (`GET /v13/deployments/edbahn.app`) and switch when it changes. A fixed deployment id goes quiet as soon as the next merge goes live. These lines carry the app's own messages, not each request's status code.
- **Rolling back:** see "Rolling back production" below.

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
- **Seeing the runs:** on the host, Observability, then Schedules, which shows each schedule's run history. CLI: `vercel schedules executions list signup-limits --since 7d`. They are not listed in the project's older cron-jobs field.
- **Switching one off:** on the host, Observability, then Schedules, then the menu next to "Run Schedule", then Disable. Undo it the same way. CLI: `vercel schedules disable signup-limits`. Removing it from `vercel.json` also works, from the next production build. The older "Disable Cron Jobs" button does not affect schedules.

## Database

- **Where:** Neon, project `edwind-24`, PostgreSQL 16.
- **Schema:** `prisma/schema.prisma`.
- **How schema changes reach production:** see "Changing the production schema" below.
- **Backups and restore:** the provider keeps one day of history on this plan (its API says 1 day). Before each schema change ops also makes a restore point (step 2 below). No other backup is recorded.

## Changing the production schema

### Where things stand (checked by ops on 2026-12-29, Refs #13)

- **Production's structure matches `prisma/schema.prisma` exactly.** Checked on a throwaway copy of production, comparing structure only, with no data read.
- **The migrations folder does not match.** It doesn't replay on an empty database: the index migration needs a column that a migration sorting after it adds. And production has three tables, a column and about 18 indexes that no migration creates. Production was changed outside the migrations. M8.2 fixes that with a new baseline.
- **Production's migration history couldn't be read.** Cloud sessions can't connect to the database directly; they reach it only through the provider's API, which gives structure but not rows. Until M8.2, nobody knows which migrations production thinks it has.
- **So, until M8.2:** never run `prisma migrate deploy`, `prisma migrate dev` or `prisma db push` against production. Don't add folders to `prisma/migrations` either. Use the steps below.

### The steps, for additive changes only

Additive means new tables, new columns that are optional or have a default, and new indexes. Anything that renames, drops or rewrites goes to the owner first.

1. **eng writes the change.** Edit `prisma/schema.prisma`, then make its SQL from the old and new schema files. This needs no database:
   `npx prisma migrate diff --from-schema-datamodel <old schema file> --to-schema-datamodel prisma/schema.prisma --script`
   The SQL goes in the pull request for review. The code that uses the change waits for step 6.
2. **ops makes a restore point.** A branch of production, made by the provider's API, named `restore-before-<change>-<yyyymmdd>`.
3. **ops tries it on a copy.** Make a branch of production named `ops-<change>-throwaway-copy-<yyyymmdd>`, and fetch its structure through the API (structure only, no data). Load that into a local Postgres, apply the SQL, and check that `prisma migrate diff` against the new schema file shows 0 differences. Then delete the copy.
4. **The SQL is applied to production.** Who does it and how is not decided yet; the owner chooses. Until then nothing changes the production schema.
5. **ops checks production.** Make a fresh copy, fetch its structure, check 0 differences against the new schema file, then delete the copy.
6. **The code that uses the change merges.** Structure first, code second, so the code running at every moment can read the database.
7. **Undo, if needed.** An added item can be dropped with one statement. If data was harmed, restoring from the restore point overwrites production, so it goes to the owner.
8. **Clean up.** ops deletes the restore point after 7 days. The plan allows 10 branches.

Tried once on 2026-12-29: a sample optional column, applied to a copy of production's structure and checked (0 differences), then undone (0 differences). Production was not touched.

## Checks

- **Before code goes in:** none run on their own. No tests exist. `scripts/lint-api-routes.sh` exists and passes, with warnings.
- **By hand, until M0:** `pnpm install --frozen-lockfile`, `npm run build`, `bash scripts/lint-api-routes.sh`.
- **By hand, for a change to the look or to a design package:** a picture of every key screen, before and after, in light and dark mode, wide and on a phone, then a list of what changed. It uses made-up data and a made-up person, on this machine only: it refuses a database elsewhere. It needs a local PostgreSQL server and Playwright, which cloud sessions have. It is not part of `pr-check`.

  ```bash
  export TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres   # a server on this machine
  node tests/pictures/data.mjs                                             # once: makes the database "edwind_pictures"
  node tests/pictures/take.mjs before --app ../main-copy                   # another copy of the app, installed and built
  node tests/pictures/take.mjs after                                       # this copy, built
  node tests/pictures/compare.mjs before after
  ```

  Each set takes about 3 minutes and works on a copy of the data, removed at the end. Compare only sets made from the same data: made again, some rows come in another order. The same build twice is not always equal to the pixel: the landing page moves by itself, and the letters on the project cards can be drawn a hair differently ("0 changes, 0 elements moved"). If another screen differs for no reason, take it again with `--only <screen>`. The screens are listed in `tests/pictures/screens.mjs`.

## Working on it locally

- `pnpm install`, then the dev server on port 8081 (`npm run dev`).
- Environment variables: their names are in `docs/keys.md`. Values never go in the repository.
