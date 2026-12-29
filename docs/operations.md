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
- **Pull requests and other branches:** not built. The project's "Ignored Build Step" setting skips everything except production.
- **Documents-only merges:** planned (M0.9, Refs #18), not set yet. Today they still build production. Once set: when every file a merge changes is a `.md` file or sits in `docs/`, `gomad/` or `.claude/`, the host skips the build and production keeps running the code it has. The next code merge builds everything since. When in doubt (no earlier deployment to compare with, or more than 10 commits since it) the host builds.
- **The Ignored Build Step setting.** Today: `if [ "$VERCEL_ENV" == "production" ]; then exit 1; else exit 0; fi`. Planned:
  `[ "$VERCEL_ENV" != production ] && exit 0; git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . ':(exclude)*.md' ':(exclude)docs/' ':(exclude)gomad/' ':(exclude).claude/'`
  Exit 0 skips the build; anything else builds. To undo, set it back to today's setting.
- **Install and build:** `pnpm install`, then `pnpm build` (which runs `prisma generate && next build`).
- **Node:** the project setting is 24. `package.json` allows any version from 20 up, and the version a build really used should be read from its log.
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

## Database

- **Where:** Neon, project `edwind-24`, PostgreSQL 16.
- **Schema:** `prisma/schema.prisma`.
- **How schema changes reach production:** not recorded. Find out before the next schema change.
- **Backups and restore:** not recorded.

## Checks

- **Before code goes in:** none run on their own. No tests exist. `scripts/lint-api-routes.sh` exists and passes, with warnings.
- **By hand, until M0:** `pnpm install --frozen-lockfile`, `npm run build`, `bash scripts/lint-api-routes.sh`.

## Working on it locally

- `pnpm install`, then the dev server on port 8081 (`npm run dev`).
- Environment variables: their names are in `docs/keys.md`. Values never go in the repository.
