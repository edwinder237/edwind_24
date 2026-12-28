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
- **Install and build:** `pnpm install`, then `pnpm build` (which runs `prisma generate && next build`).
- **Node:** the project setting is 24. `package.json` allows any version from 20 up, and the version a build really used should be read from its log.
- **Rolling back:** not recorded. The host keeps earlier deployments, and promoting one back is the usual way.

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
