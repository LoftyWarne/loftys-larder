# Lofty's Larder — Feature Specs

Derived from `plan.md`. Each feature is sized for a single sitting (up to ~4 hours). Cross-references to the design decision log use `[DEC-TBD: <subject>]` placeholders; the log itself is written in a later phase, at which point these tags become real `DEC-NN` references.

Conventions:
- **Reuse note** appears only where designing for reuse from day one materially affects the implementation.
- Commit messages follow Conventional Commits.
- The **gate check** in each Definition of Done is the simplest end-to-end action that proves the feature works in the running system — not just that it compiles or passes a unit test.
- Each FEAT has a **Status** line under its Estimate: `Not built`, `Shipped YYYY-MM-DD` (the date of the commit that closes it, not of its deploy), or `Removed by DEC-nn`. A new FEAT starts at `Not built`. Checks only the user can do are listed under **Waiting on you** in `docs/session-notes.md`, not here.

---

## Model tiers

A FEAT's tier says how much model it needs and how heavy its review is. Kick-off proposes one, because the FEATs here name none. A model name means its latest version. Effort levels can mean different amounts of thinking on a new version, so review the tiers when one comes out. Last reviewed 2026-12-23.

| Tier | Model | Effort | Review path | For |
|---|---|---|---|---|
| Deep | Opus | `xhigh` | Full | New domain logic whose correctness rests on a lock, or on several tables agreeing: reservations, settling stock |
| Careful | Opus | `high` | Full | New domain logic, a shared piece other features call, a model feature, or sign-in |
| Standard | Sonnet | `high` | Combined | A screen or an integration with behaviour of its own, on contracts that exist |
| Light | Sonnet | `medium` | Combined | A view or wiring over pieces that exist, or a small fix to one |

Fable isn't used: it costs more than it gains over Opus at `xhigh`.

---

## Phase 1 — Infrastructure & CI

### FEAT-01 — Monorepo scaffolding

**Goal:** Stand up a pnpm-workspace monorepo with `/backend`, `/frontend`, `/shared`, ESM-only, strict TypeScript, Node LTS pinned. `[DEC-TBD: ESM-only across all workspaces]` `[DEC-TBD: pnpm workspaces with /shared as the type-pipeline carrier]`

**Estimate:** 1–2 hr. **Depends on:** none. **Enables:** FEAT-02, 03, 04.

**Status:** Shipped 2026-05-16.

**Reuse note:** The `/shared` workspace contract — what gets exported, how Zod schemas are organised, where the tRPC router type lives — is set here and touched by every subsequent feature. Get this shape right before recipes/plans start producing schemas.

**Files:**
- `package.json` (root, private, workspaces)
- `pnpm-workspace.yaml`, `.nvmrc`, `.gitignore`, `.editorconfig`
- `tsconfig.base.json`, `backend/tsconfig.json`, `frontend/tsconfig.json`, `shared/tsconfig.json`
- `backend/package.json`, `frontend/package.json`, `shared/package.json`
- `shared/src/index.ts` (placeholder barrel)

**Acceptance criteria:**
- `pnpm install` succeeds with no peer-dep warnings from a fresh clone
- Node LTS pinned in all three workspaces' `engines` field and in `.nvmrc`
- All workspaces use `"type": "module"` and ESM import syntax
- `tsconfig.base.json` sets `strict: true`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`
- `pnpm -r typecheck` exits 0 on placeholder content
- `/shared` exports a type-only barrel ready to hold the tRPC router type

**Implementation notes:**
- Top-level `package.json` is `"private": true` and carries shared dev tooling (TypeScript, ESLint, Prettier) at root with `*` versions resolved by pnpm.
- Use path aliases sparingly; explicit relative imports across workspaces are clearer.

**Manual verification:**
1. Delete `node_modules` and lockfile, run `pnpm install` — clean install.
2. `pnpm -r typecheck` from root.
3. `node --version` matches `.nvmrc`.

**Common gotchas:**
- A CJS-only dependency will surface as an ERR_REQUIRE_ESM at runtime, not at install. Sanity-check critical deps support ESM before pinning.
- Without `"moduleResolution": "NodeNext"`, TypeScript will accept extension-less imports that Node refuses to run.

**Definition of done:**
- Tests cover: nothing yet (placeholder test added in FEAT-07).
- Commit: `chore(infra): scaffold pnpm monorepo with backend/frontend/shared workspaces`
- Gate check: from a fresh clone, `pnpm install && pnpm -r typecheck` exits 0.

---

### FEAT-02 — Local dev Docker Compose

**Goal:** One-command local environment running Postgres for dev and tests.

**Estimate:** 1–2 hr. **Depends on:** FEAT-01. **Enables:** FEAT-03, FEAT-09, all backend integration tests.

**Status:** Shipped 2026-05-16.

**Files:**
- `docker-compose.yml`
- `.env.example` (DB URL, port)
- `README.md` (dev-start section)

**Acceptance criteria:**
- `docker compose up -d postgres` starts Postgres with `pg_trgm` extension creatable
- Persistent named volume so data survives container restarts
- Distinct dev DB and test DB available (or scripted setup for the test DB)
- `.env.example` documents `DATABASE_URL` shape; real `.env` is gitignored
- Exposed port doesn't collide with a system Postgres if one is running (use a non-5432 host port)

**Implementation notes:**
- Compose file should declare Postgres only at this stage. Fastify and Vite stay on the host during local dev (faster reload, simpler debugging) — Compose is for the database and any future stateful service.
- Pin the Postgres image to an explicit minor version, not `latest`.

**Manual verification:**
1. `docker compose up -d postgres`
2. `psql $DATABASE_URL -c 'select version();'` returns the pinned version.
3. `psql $DATABASE_URL -c 'create extension if not exists pg_trgm;'` succeeds.

**Common gotchas:**
- Default host port 5432 collides with a local Postgres install. Pick a non-default mapped port from the start.
- Without a named volume, `docker compose down -v` wipes data; that's correct but documenting the distinction prevents surprises.

**Definition of done:**
- Tests cover: not applicable.
- Commit: `chore(infra): add docker-compose for local Postgres with pg_trgm`
- Gate check: `docker compose up -d postgres` then `psql $DATABASE_URL -c '\dx'` lists `pg_trgm`.

---

### FEAT-03 — Backend Fastify scaffold

**Goal:** Boot a Fastify server with Pino logging (per-request `req.id`), `@fastify/helmet`, `@fastify/static`, `@fastify/cors` (dev-only), and a mounted tRPC adapter at `/api/trpc/*` exposing one placeholder procedure. `[DEC-TBD: req.id propagated end-to-end]` `[DEC-TBD: CORS only in dev; prod is same-origin]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-01. **Enables:** every backend procedure thereafter.

**Status:** Shipped 2026-05-17.

**Reuse note:** The plugin-registration order and the tRPC context shape (`req`, `reply`, `session`) are decided here. Every later procedure inherits them. The pre-handler auth hook (added in FEAT-14) will plug into this same pipeline — leave a comment marking the insertion point.

**Files:**
- `backend/src/server.ts` (boot)
- `backend/src/plugins/logger.ts`, `backend/src/plugins/security.ts`
- `backend/src/trpc/context.ts`, `backend/src/trpc/router.ts`, `backend/src/trpc/init.ts`
- `backend/src/config.ts` (env loader with Zod)
- `shared/src/router-type.ts` (exports `AppRouter` type)
- `backend/package.json` (deps: `fastify`, `@fastify/helmet`, `@fastify/static`, `@fastify/cors`, `pino`, `@trpc/server`, `zod`, `tsx`)

**Acceptance criteria:**
- Server boots and logs a startup line with the bound port
- Pino HTTP plugin generates a `req.id` on every request and includes it in access logs
- `@fastify/helmet` registered with default options (CSP customised in FEAT-48)
- tRPC mounted at `/api/trpc/*` with one placeholder `health.ping` procedure returning `{ ok: true, reqId: string }`
- Calling `health.ping` from a script using `@trpc/client` returns the expected shape
- CORS enabled in dev with origin restricted to the Vite dev server URL; disabled in prod build
- Env loader validates required vars on boot and exits with a clear error on missing values
- `AppRouter` type exported from `/shared` (not the router runtime)

**Implementation notes:**
- The tRPC context factory pulls `req.id` and passes it through so downstream procedures can log with correlation.
- Keep `@fastify/static` registered but pointed at a placeholder dir for now; real `dist/` wiring lands with FEAT-05.
- Use `tsx watch` for local dev; the prod bundle path (esbuild) is added in FEAT-05.

**Manual verification:**
1. `pnpm --filter backend dev`
2. `curl http://localhost:3000/api/trpc/health.ping?batch=1&input=%7B%220%22%3A%7B%7D%7D` returns 200 with `reqId` populated.
3. Server log line for that request includes the same `reqId`.

**Common gotchas:**
- Registering `@fastify/static` without a `prefix` swallows `/api/*` routes. Mount static at root and ensure tRPC's prefix wins by registration order or use `prefix: '/api/static'`.
- Pino's `genReqId` must produce a non-empty string; the default is fine but verify it's enabled.
- Avoid `console.log` anywhere — once Axiom transport lands (FEAT-44), only Pino entries get aggregated.

**Definition of done:**
- Tests cover: server boots, env validation rejects missing required vars, `health.ping` returns the expected shape (Vitest + supertest-style probe).
- Commit: `feat(backend): scaffold Fastify with Pino, helmet, and tRPC adapter`
- Gate check: `curl` the placeholder procedure and observe the matching `reqId` in the log.

---

### FEAT-04 — Frontend Vite/React scaffold

**Goal:** Boot a Vite + React + Tailwind + shadcn/ui + TanStack Router + TanStack Query + tRPC client + React Hook Form app proxying `/api/*` to Fastify. Render one page that calls `health.ping` and shows the result. `[DEC-TBD: Vite server.proxy for dev same-origin]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-01, 03. **Enables:** every frontend view thereafter.

**Status:** Shipped 2026-05-17.

**Reuse note:** The tRPC client config, the TanStack Query default options, the router root layout, and the Tailwind/shadcn theme tokens all get set here and reused everywhere. Decide the QueryClient defaults (stale time, retry policy) deliberately — changing them later is invasive.

**Files:**
- `frontend/index.html`, `frontend/vite.config.ts`
- `frontend/src/main.tsx`, `frontend/src/app.tsx`, `frontend/src/router.tsx`
- `frontend/src/lib/trpc.ts` (client setup)
- `frontend/src/lib/query-client.ts`
- `frontend/src/routes/_root.tsx`, `frontend/src/routes/index.tsx`
- `frontend/src/index.css` (Tailwind directives)
- `frontend/tailwind.config.ts`, `frontend/postcss.config.js`
- `frontend/components.json` (shadcn config)
- `frontend/package.json` (deps: `react`, `react-dom`, `@tanstack/react-router`, `@tanstack/react-query`, `@trpc/client`, `@trpc/react-query`, `react-hook-form`, `@hookform/resolvers`, `zod`, `tailwindcss`, `clsx`, `tailwind-merge`, `lucide-react`, shadcn primitives as needed)

**Acceptance criteria:**
- `pnpm --filter frontend dev` serves on Vite's port; `/api/*` proxied to Fastify
- `AppRouter` type imported from `/shared`; tRPC client fully typed (autocomplete works on procedures)
- TanStack Router root layout + index route render
- Tailwind base styles applied; shadcn `Button` primitive renders without runtime errors
- Index page calls `trpc.health.ping.useQuery()` and displays `reqId`
- Vite production build (`pnpm --filter frontend build`) succeeds and emits to `frontend/dist/`

**Implementation notes:**
- Configure `vite.config.ts` `server.proxy` for `/api` → Fastify host. Same-origin in dev mirrors prod.
- Set QueryClient defaults thoughtfully: `staleTime` of a few seconds for most queries, `retry: 1`, `refetchOnWindowFocus: false` for development sanity. Revisit per query as needed.
- shadcn init via CLI (`pnpm dlx shadcn@latest init`) then add primitives as features need them.

**Manual verification:**
1. `pnpm --filter frontend dev`, open the page in a browser.
2. The displayed `reqId` matches the one logged by Fastify for that request.
3. `pnpm --filter frontend build` emits `dist/` with hashed assets.

**Common gotchas:**
- Importing the tRPC *runtime* from backend will pull server code into the bundle. Import only the *type* from `/shared` via `import type`.
- TanStack Router code-generation: if using the file-based router, ensure the generator runs in dev and CI; otherwise route trees go stale.
- Tailwind's content globs must include `frontend/src/**/*.{ts,tsx}` or classes get tree-shaken out of dev too.

**Definition of done:**
- Tests cover: index route renders the result from a mocked `health.ping` (RTL).
- Commit: `feat(frontend): scaffold Vite/React with Tailwind, shadcn, TanStack, tRPC client`
- Gate check: open the index page in the browser, see the `reqId` from the server displayed live.

---

### FEAT-05 — Production multi-stage Dockerfile + fly.toml

**Goal:** Build a production image that bundles the backend via esbuild and serves the frontend via `@fastify/static`, plus a `fly.toml` ready to deploy. (DEC-61: esbuild bundle in prod, tsx in dev; DEC-62: multi-stage Dockerfile; DEC-60: single Fly app serves API and frontend same-origin; DEC-63: single region lhr; DEC-64: auto-stop enabled.)

**Estimate:** 2–3 hr. **Depends on:** FEAT-03, 04. **Enables:** FEAT-06.

**Status:** Shipped 2026-05-17.

**Files:**
- `Dockerfile` (multi-stage)
- `fly.toml`
- `backend/build.ts` or esbuild config
- `.dockerignore`

**Acceptance criteria:**
- Stage 1 builds the frontend with `pnpm --filter frontend build`
- Stage 2 bundles the backend with esbuild into a single file
- Final stage: minimal Node base image, copied bundle, copied `frontend/dist/`, runs the bundle directly with `node`
- `@fastify/static` serves `frontend/dist/` at `/` in production
- `docker build .` produces an image; `docker run -p 3000:3000 -e DATABASE_URL=... <image>` boots and serves the frontend at `/` and the API at `/api/*`
- `fly.toml` declares region `lhr`, the listening port, `auto_stop_machines = "stop"`, `min_machines_running = 0`, and the health-check path (`/api/health` — endpoint built in FEAT-47)
- Image size is reasonable (< ~300 MB; smaller is better with `node:lts-slim` or `node:lts-alpine` + esbuild bundling)

**Implementation notes:**
- esbuild config: `platform: 'node'`, `format: 'esm'`, `bundle: true`, `target: 'node20'` (or current LTS), `external: []` (bundle everything except optional native modules — verify which deps must remain external; native bindings for `pg` typically need to be installed, not bundled).
- `.dockerignore` must exclude `node_modules`, `**/dist`, `.env*`, `.git`.

**Manual verification:**
1. `docker build -t loftys-larder .`
2. `docker run --rm -p 3000:3000 -e DATABASE_URL=<local> loftys-larder`
3. Visit `http://localhost:3000` — frontend loads; API call to `health.ping` succeeds.

**Common gotchas:**
- `pg` and other native-binding deps may need to stay outside the bundle. Mark them `external` in esbuild and include them via a stripped `package.json` in the final stage, or use an SEA-style bundler. Verify what works for the chosen dep set.
- Multi-stage caching: order COPYs so `package.json` and lockfile come before source code; dependency installs cache between rebuilds.
- Don't run as root in the final image; create a non-root user.

**Definition of done:**
- Tests cover: not applicable (build artefact verification only).
- Commit: `feat(infra): production Dockerfile and fly.toml`
- Gate check: locally-built image serves the frontend at `/` and answers `health.ping` at `/api/trpc/`.

---

### FEAT-06 — Fly.io initial deploy + Cloudflare DNS

**Goal:** A one-shot `flyctl deploy` puts the production image live, reachable via the registered domain through Cloudflare orange-cloud DNS with `/api/*` bypassing cache. `[DEC-TBD: Cloudflare in front of Fly with /api/* cache bypass]`

**Estimate:** 3–4 hr (ops-heavy, includes domain purchase, DNS propagation waits). **Depends on:** FEAT-05. **Enables:** FEAT-13, FEAT-49.

**Status:** Shipped 2026-05-20.

**Files:**
- `fly.toml` (updated with app name)
- `README.md` deploy section
- Notes captured to feed `OPERATIONS.md` later (FEAT-51)

**Acceptance criteria:**
- Domain registered via Cloudflare Registrar
- `flyctl launch` (or `flyctl apps create` + `flyctl deploy`) deploys the image to `lhr`
- Custom domain attached to the Fly app; Fly certificate issued and validated
- Cloudflare DNS proxied (orange cloud) pointing to the Fly app
- Cloudflare cache rule: bypass cache for `/api/*`
- HTTPS works from a browser on both the apex and a `www` subdomain (decide and document which is canonical)
- Frontend loads; `health.ping` succeeds against the production URL

**Implementation notes:**
- Park the domain at this stage; email setup (SPF/DKIM/DMARC for Resend) lands in FEAT-13.
- Use `flyctl secrets set DATABASE_URL=…` before attaching Postgres in FEAT-09 — or rely on `flyctl postgres attach` to inject it.
- Document every CLI command run; many of these are not idempotent and will be needed for the restore drill (FEAT-51).

**Manual verification:**
1. `curl -I https://<domain>/` returns 200 with Cloudflare headers.
2. `curl https://<domain>/api/trpc/health.ping?batch=1&input=%7B%220%22%3A%7B%7D%7D` returns the expected shape.
3. Cloudflare dashboard shows `/api/*` cache rule active.

**Common gotchas:**
- Fly issues two certs (Let's Encrypt and Cloudflare-origin). Both should validate before declaring done.
- Cloudflare's "Always Use HTTPS" + Fly's HTTP→HTTPS redirect can produce a redirect loop. Pin one side as the redirect authority.
- Orange-cloud + HTTP/3 on Cloudflare with an HTTP/1.1 origin: not a problem in practice but worth verifying.

**Definition of done:**
- Tests cover: not applicable.
- Commit: `chore(infra): deploy to Fly behind Cloudflare DNS`
- Gate check: hit the production URL in a browser, see the frontend with a live `health.ping` round-trip.

---

### FEAT-07 — GitHub Actions CI

**Goal:** Every push to any branch runs lint, typecheck, and one placeholder test in CI.

**Estimate:** 1–2 hr. **Depends on:** FEAT-01. **Enables:** FEAT-49 (deploy workflow extends this).

**Status:** Shipped 2026-05-20.

**Files:**
- `.github/workflows/ci.yml`
- Root `package.json` scripts: `lint`, `typecheck`, `test`
- `vitest.config.ts` (one in each workspace that has tests)
- `eslint.config.js`, `.prettierrc`

**Acceptance criteria:**
- Workflow triggers on `push` to all branches and `pull_request` to `main`
- Uses `pnpm/action-setup` with the lockfile-matching version
- Caches the pnpm store keyed on `pnpm-lock.yaml`
- Runs `pnpm -r lint`, `pnpm -r typecheck`, `pnpm -r test`
- At least one passing Vitest test exists (placeholder) so the test step is meaningful
- Workflow runs in under ~3 minutes for a no-op change

**Implementation notes:**
- A single job is fine at this stage; split into matrix/parallel jobs only if wall time becomes annoying.
- ESLint config: `@typescript-eslint` strict-type-checked rules; let Prettier handle formatting.

**Manual verification:**
1. Push a branch with an intentional type error — CI fails on the typecheck step.
2. Push a fix — CI green.

**Common gotchas:**
- Forgetting to pin the pnpm version in `package.json` `packageManager` causes drift between local and CI.
- `pnpm -r test` will silently pass if no workspace has a test script. Confirm the placeholder test actually runs.

**Definition of done:**
- Tests cover: one placeholder Vitest test in `/backend` or `/shared`.
- Commit: `ci: lint, typecheck, and test on every push`
- Gate check: an intentionally broken PR shows red checks in the GitHub UI.

---

### FEAT-08 — `pg-pool` sizing decision (estimated; load run deferred)

**Goal:** Commit a `pg-pool` size and confirm the Fly machine class so FEAT-09 has a number to consume. Per DEC-71, document the reasoning and the revisit triggers. The synthetic-load run the original plan called for is deferred — `health.ping` doesn't hit the DB yet, so a measurement now would only probe the Node baseline, not the real `pg-pool` allocation under traffic. FEAT-09 opens that measurement window if the estimate proves wrong. `[DEC-TBD: pg-pool size committed in Phase 1; estimated against workload ceiling + image footprint, with named revisit triggers]`

**Estimate:** 30 min (docs only). **Depends on:** FEAT-06 (for the runtime image footprint reference in the FEAT-05 session note). **Enables:** FEAT-09.

**Status:** Shipped 2026-05-20.

**Files:**
- `docs/measurements.md` — chosen pool size, machine class, reasoning, revisit triggers.
- `fly.toml` — confirmed unchanged at `shared-cpu-1x@512mb` (no edit; the FEAT verifies the decision rather than touching the file).

**Acceptance criteria:**
- A pool size in the 5–10 range is committed in `docs/measurements.md` with the reasoning written down.
- The Fly machine class is confirmed in `docs/measurements.md` (and matches the live `fly.toml`).
- The file explicitly flags itself as an *estimate*, not a measurement, so future archaeology isn't misled.
- DEC-71's revisit triggers are listed, plus the FEAT-specific addendum (FEAT-09 traffic with peak RSS > 70% of the machine ceiling, or sustained `pg-pool` queue depth > 0).
- DEC-71 and `docs/plan.md`'s three "measure" references are updated to match the estimate framing.

**Implementation notes:**
- The synthetic-load procedure (autocannon against the deployed `health.ping`, `flyctl machine status --json` snapshots, dashboard memory chart) is captured *in `docs/measurements.md`* as the procedure to run if a revisit trigger fires. Don't lose it — that's the empirical fallback.

**Manual verification:** The decision is reviewable in `docs/measurements.md`; the pool size value gets used in FEAT-09.

**Common gotchas:**
- The instinct to pick the lower end of the range "to be safe" inverts the cost asymmetry. Connection-exhaustion is a correctness failure; over-provisioning is a few idle sockets. Default to the upper bound at this scale.
- Don't downgrade the machine class to 256MB pre-emptively just because the FEAT-05 image footprint is small — wait for FEAT-09's real DB load before reclaiming that headroom.

**Definition of done:**
- Tests cover: not applicable.
- Commit: `docs(infra): record pg-pool sizing decision (estimated; revisit per DEC-71)`
- Gate check: open `docs/measurements.md`; the chosen pool size, machine class, reasoning, and revisit triggers are all present, and the file explicitly flags itself as an estimate.

---

## Phase 2 — Database & auth

### FEAT-09 — Drizzle infrastructure

**Goal:** Wire up Drizzle with its migration tooling, pg-pool sized per FEAT-08, snake_case→camelCase column mapping, and the `$onUpdate` hook for `updatedAt`. `[DEC-TBD: snake_case in DB, camelCase in code]` `[DEC-TBD: updatedAt via $onUpdate, not relied on as convention]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-02, 08. **Enables:** FEAT-10, 11, 12, every backend procedure.

**Status:** Shipped 2026-05-20.

**Reuse note:** The `householdId` constant (`CURRENT_HOUSEHOLD_ID` from a config module) is introduced here and every domain query for the rest of the project consumes it. Co-locate it with the Drizzle DB instance so it's hard to forget. `[DEC-TBD: CURRENT_HOUSEHOLD_ID as config constant, no scope threading]`

**Files:**
- `backend/src/db/index.ts` (Drizzle instance + pool)
- `backend/src/db/schema/index.ts` (barrel; per-table files added in 10/11/12)
- `backend/drizzle.config.ts`
- `backend/src/config.ts` (extended with `CURRENT_HOUSEHOLD_ID`)
- `backend/package.json` (deps: `drizzle-orm`, `drizzle-kit`, `pg`, `@types/pg`)

**Acceptance criteria:**
- `pg-pool` configured with size from FEAT-08
- Drizzle instance exported with type-safe schema map (empty schema OK at this stage)
- `drizzle-kit generate` and `drizzle-kit migrate` run from a workspace script
- Migrations directory committed (`backend/drizzle/`)
- `CURRENT_HOUSEHOLD_ID` constant exposed from config; documented as the read site every domain query must use
- A `withTransaction(fn)` helper exported for multi-statement writes

**Implementation notes:**
- Use Drizzle's column name mapping (`name: varchar('name')` declared on a camelCase property, mapping to snake_case at the column level).
- The `withTransaction` helper sits at the DB module and is the only sanctioned way to wrap multi-statement work — patterns that bypass it will skew transaction-boundary discipline.
- Don't add tables yet; this feature is plumbing only.

**Manual verification:**
1. `pnpm --filter backend db:generate` produces an (empty) migration.
2. `pnpm --filter backend db:migrate` runs cleanly against the Compose Postgres.
3. Reading the source, `CURRENT_HOUSEHOLD_ID` is obviously the canonical scope read.

**Common gotchas:**
- Pool exhaustion under test concurrency. Tests need either a smaller pool or a per-test connection pattern.
- `drizzle-kit` sometimes generates migrations against a stale schema if not run after every schema change; CI should fail if `git status` shows uncommitted migrations.

**Definition of done:**
- Tests cover: Drizzle DB instance constructs and `select 1` round-trips (Testcontainers smoke).
- Commit: `feat(db): wire up Drizzle with pg-pool, migrations, and household scope constant`
- Gate check: run an empty migration against local Postgres; subsequent `health.ping`-style probe with a `db.execute(sql\`select 1\`)` returns the expected value.

---

### FEAT-10 — Schema: auth, household, reference tables (with seeds)

**Goal:** Add the Better Auth tables (users with `theme_preference`, sessions, accounts, verifications), `households` (single seed row), and the read-only reference tables — `ingredient_categories`, `units_of_measurement`, `preparation_types`, `meal_occasions` (Lunch, Dinner) — with their seed data. `[DEC-TBD: single-household MVP, schema multi-tenancy-ready]` `[DEC-TBD: theme_preference column on users]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-09. **Enables:** FEAT-11, 12, 14.

**Status:** Shipped 2026-05-21.

**Files:**
- `backend/src/db/schema/auth.ts` (per Better Auth's required shape)
- `backend/src/db/schema/household.ts`
- `backend/src/db/schema/reference.ts`
- `backend/src/db/seeds/reference.ts`
- `backend/src/db/seeds/household.ts`
- `backend/src/db/seeds/index.ts` (`runSeeds` runner; CLI + tests both consume it)
- A seed runner script (`backend/scripts/seed.ts`)

**Acceptance criteria:**
- Better Auth tables match the library's expected shape (verify against Better Auth's Drizzle adapter docs)
- `users.themePreference` enum (`system | light | dark`, default `system`)
- `households` has a `name` column and one seeded row; `id uuid PK` matching `CURRENT_HOUSEHOLD_ID` from `backend/src/config.ts` (chosen over the spec's original `smallint` to align with DEC-17's multi-tenancy-ready clause; rationale in `docs/session-notes.md` FEAT-10 entry)
- All reference tables have `UNIQUE` on the user-visible name field
- `meal_occasions` seeded with Lunch and Dinner
- Seeds are idempotent (re-run safely)
- Migration applied to local DB; `\d users` and `\d ingredient_categories` show expected shape

**Implementation notes:**
- Seed runner: read seed modules and `INSERT … ON CONFLICT DO NOTHING` for idempotence; all inserts wrapped in a single `withTransaction` (cross-cutting #4) so a mid-sequence failure rolls everything back.
- Better Auth may require specific column names/types — follow its docs precisely; if there's a mismatch, the magic-link flow fails late and confusingly.
- Reference seeds beyond Lunch/Dinner are opinionated MVP lists (`INGREDIENT_CATEGORIES`, `UNITS_OF_MEASUREMENT`, `PREPARATION_TYPES` exported from `backend/src/db/seeds/reference.ts`). Edit at source — not via DB-only inserts — so reseeding stays authoritative.

**Manual verification:**
1. `pnpm --filter backend db:migrate` then `pnpm --filter backend seed`.
2. `psql` and confirm one household row, two meal occasions, expected categories/units/prep types.

**Common gotchas:**
- Better Auth uses string IDs for users; downstream FKs must match the column type exactly.
- Don't seed user rows here — users are created via the auth flow (FEAT-14).

**Definition of done:**
- Tests cover: seeds are idempotent on a second run; required reference rows exist after seeding.
- Commit: `feat(db): auth tables, household, and reference data with seeds`
- Gate check: fresh DB → migrate → seed → reference tables fully populated; `select count(*) from households` returns 1.

---

### FEAT-11 — Schema: recipes domain

> **Amended by DEC-87** — `paired_recipe_id` (and its CHECK) was later removed.
> Migration `0009` drops the column; the recipe model is base / serving variation
> / standalone. References to it below are retained as shipped history.

**Goal:** Add `ingredients`, `recipes` (with `is_base`, `base_recipe_id` and their CHECK constraints), `recipe_ingredients` (surrogate PK, no uniqueness), `recipe_method`, `recipe_drafts`, `recipe_sources`, `related_recipes`, `recipe_ratings`, `recipe_comments`. Include the trigram GIN indexes. `[DEC-TBD: surrogate key on recipe_ingredients, duplicates intentional]` `[DEC-TBD: soft-delete recipes for historical plan rendering]` `[DEC-TBD: server-side draft persistence keyed by user+recipe]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-10. **Enables:** FEAT-17, 19, 20, 22, 24, 25, 26.

**Status:** Shipped 2026-05-21.

**Files:**
- `backend/src/db/schema/ingredients.ts`
- `backend/src/db/schema/recipes.ts` (recipes + recipe_ingredients + recipe_method + recipe_sources)
- `backend/src/db/schema/recipe-drafts.ts`
- `backend/src/db/schema/recipe-social.ts` (related, ratings, comments)
- New migration files

**Acceptance criteria:**
- All listed tables created with columns, FKs, CHECKs, UNIQUEs, and `ON DELETE` actions matching `plan.md`'s data model
- `pg_trgm` extension enabled in a migration before the GIN indexes
- GIN indexes on `lower(name)` for `ingredients` and `recipes`
- CHECK on `recipes`: `base_recipe_id != recipe_id`, `NOT (is_base AND base_recipe_id IS NOT NULL)` (the `recipes_base_xor_variation` constraint)
- CHECK on `related_recipes`: `recipe_one_id < recipe_two_id`
- `recipe_ingredients` has surrogate `recipe_ingredient_id`, no `(recipe_id, ingredient_id)` unique constraint
- `recipe_drafts`: `UNIQUE (user_id, recipe_id)` (relying on Postgres NULL semantics for multiple new-recipe drafts); `user_id` FK `ON DELETE RESTRICT`
- All tombstone-able FK columns set to `ON DELETE SET NULL` (per plan), the rest `ON DELETE RESTRICT`

**Implementation notes:**
- The `is_base`/`base_recipe_id` CHECK enforces the "base XOR serving-variation" rule at the DB layer.
- The trigram index migration must `CREATE EXTENSION IF NOT EXISTS pg_trgm` before index creation.
- Self-referential FKs in Drizzle need a forward declaration pattern; verify the codegen handles it.

**Manual verification:**
1. Migration applies cleanly.
2. `psql`: `\d recipes` shows all expected columns, constraints listed, indexes present.
3. Attempt insert violating each CHECK from psql; each is rejected.

**Common gotchas:**
- A user trying to FK to `users.id` will fail if the column type doesn't exactly match Better Auth's user PK.

**Definition of done:**
- Tests cover: each CHECK constraint rejects bad inserts; FK `ON DELETE` actions behave as specified (e.g. deleting a user nulls `recipes.added_by_user_id` if RESTRICTed elsewhere isn't violated — actually `added_by_user_id` is SET NULL so user deletion paths get exercised in FEAT-35 tests).
- Commit: `feat(db): recipes, ingredients, drafts, and social tables`
- Gate check: migration runs; `\d` of each table matches the data model spec; CHECK constraint violations rejected from psql.

---

### FEAT-12 — Schema: meal plans and shopping list items

**Goal:** Add `meal_plans`, `meal_plan_slots` (including `cooks_base_recipe_id` / `cooks_base_servings` with their joint-set CHECK), and `shopping_list_items` (composite PK, lazy-created at read time in FEAT-38). `[DEC-TBD: slot states as enum, not dummy recipes]` `[DEC-TBD: lazy-create shopping_list_items on first GET]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-11. **Enables:** FEAT-27, 30, 35, 36.

**Status:** Shipped 2026-05-21.

**Files:**
- `backend/src/db/schema/meal-plans.ts`
- `backend/src/db/schema/shopping-list.ts`
- New migration

**Acceptance criteria:**
- `meal_plans` columns and `CHECK (start_date <= end_date)` per plan
- `meal_plan_slots`: `UNIQUE (plan_id, date, occasion_id)`; slot-type enum; `CHECK ((slot_type = 'recipe') = (recipe_id IS NOT NULL))`; joint-set CHECK on `cooks_base_recipe_id`/`cooks_base_servings` with `> 0` guard
- `cooks_base_recipe_id` FK to `recipes(recipe_id)` `ON DELETE RESTRICT`
- `shopping_list_items`: composite PK `(plan_id, ingredient_id)`, `is_checked boolean DEFAULT false`
- `meal_plans.created_by_user_id` and `meal_plan_slots.chef_user_id` both `ON DELETE SET NULL`
- CHECK that `number_of_servings IS NOT NULL` when `slot_type = 'recipe'`

**Implementation notes:**
- The `slot_type` enum is a Postgres `enum` type; declare it once and reuse via Drizzle's `pgEnum`.
- Application-layer validation that `cooks_base_recipe_id` references a recipe with `is_base = true` lives in FEAT-30; the DB only enforces the FK and joint-set.

**Manual verification:**
1. Migration applies; `\d meal_plan_slots` shows all CHECKs and the unique constraint.
2. From psql, try inserting a slot with `slot_type='recipe'` and `recipe_id IS NULL` — rejected.

**Common gotchas:**
- Postgres enums are awkward to extend later; if you anticipate a future slot type, add it now or accept a migration cost later.
- The "is_base = true" check is *application*-layer; do not be tempted to push it into a DB trigger — it's cheaper in code and matches the rest of the project's style.

**Definition of done:**
- Tests cover: each CHECK rejects the bad case; the unique constraint enforces one slot per (plan, date, occasion); FK on `cooks_base_recipe_id` rejects deletion of a referenced recipe.
- Commit: `feat(db): meal plans, slots, and shopping list items`
- Gate check: insert a plan, generate slots in psql, observe CHECK violations on misuse.

---

### FEAT-13 — Resend domain verification

**Goal:** Verify the production domain with Resend; set SPF, DKIM, and DMARC DNS records so magic-link emails reach inboxes reliably. `[DEC-TBD: Resend for magic-link email; Postmark as fallback if deliverability degrades]`

**Estimate:** 1–2 hr (mostly DNS waiting). **Depends on:** FEAT-06. **Enables:** FEAT-14.

**Status:** Shipped 2026-05-23.

**Files:** notes captured for `OPERATIONS.md` (FEAT-51).

**Acceptance criteria:**
- Resend account created; domain added
- SPF, DKIM, and DMARC records set in Cloudflare DNS per Resend's instructions
- Resend dashboard reports domain as verified
- A test send from the Resend console to a personal inbox arrives, passes SPF/DKIM/DMARC checks (verify via Gmail's "show original")

**Implementation notes:**
- DMARC: start with `p=none` so failures are visible without blocking; tighten later once real send volumes confirm alignment.
- A `from` address on the verified domain is required (e.g. `magic@<domain>`).

**Manual verification:**
1. Resend dashboard → Domains → green checkmark on the production domain.
2. Test send arrives in Gmail with no spam-folder routing; "show original" shows SPF/DKIM/DMARC = pass.

**Common gotchas:**
- Cloudflare proxying applies to A/AAAA/CNAME records by default; TXT records (SPF, DMARC) and the DKIM CNAME are unaffected, but verify the DKIM CNAME isn't accidentally proxied.
- DNS propagation can lag; allow up to a few hours before declaring failure.

**Definition of done:**
- Tests cover: not applicable.
- Commit: `chore(infra): document Resend domain verification`
- Gate check: a test email from Resend lands in a real inbox with all three auth checks passing.

---

### FEAT-14 — Better Auth integration (server)

> **Amended by DEC-114.** Sign-in now uses an emailed 8-digit code typed into the app (Better Auth `emailOTP`) instead of a magic link; read "magic link" below as "sign-in code". The `/auth/verify` route is gone.

**Goal:** Mount Better Auth at `/api/auth/*` with the magic-link provider via Resend, the Drizzle adapter, session cookies with `HttpOnly`/`SameSite=lax`/CSRF, and a Fastify pre-handler hook that rejects unauthenticated requests outside `/api/auth/*`. `[DEC-TBD: magic-link only, no passwords]` `[DEC-TBD: HttpOnly session cookies, SameSite=lax, CSRF enabled]` `[DEC-TBD: pre-handler hook enforces auth outside /api/auth/*]` `[DEC-TBD: Better Auth choice — young library, migration plan documented]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-10, 13. **Enables:** FEAT-15, every subsequent procedure (which assumes a session in context).

**Status:** Shipped 2026-05-26.

**Files:**
- `backend/src/auth/index.ts` (Better Auth config + Resend send fn)
- `backend/src/server.ts` (mount Better Auth handler at `/api/auth/*`, register pre-handler)
- `backend/src/trpc/context.ts` (extract session from request)
- `backend/src/trpc/init.ts` (`protectedProcedure` helper)

**Acceptance criteria:**
- Better Auth's handler mounted at `/api/auth/*` correctly (routes for sign-in, magic-link verify, session, sign-out)
- Drizzle adapter wired to the schema from FEAT-10
- Magic-link send goes through Resend with the verified `from` address
- Magic-link expiry set to 10 minutes
- Session cookie: `HttpOnly`, `Secure` in prod, `SameSite=lax`, signed
- CSRF protection per Better Auth defaults
- Fastify pre-handler rejects unauthenticated requests outside `/api/auth/*`, `/api/health` (when added), and (in dev) `/api/trpc/health.ping`
- tRPC context exposes `session` and `user`; `protectedProcedure` throws `TRPCError({ code: 'UNAUTHORIZED' })` if absent

**Implementation notes:**
- The Resend send function is a small adapter Better Auth calls with the link URL and recipient; keep the template plain text + a single link.
- The pre-handler must `return done()` quickly for unauth routes — don't read the session for them.
- `protectedProcedure` is the default for all domain procedures; expose `publicProcedure` only for the very small set of routes that genuinely need it.

**Manual verification:**
1. POST to the magic-link request endpoint with a fresh email; check the inbox; the email contains a valid link.
2. Click the link; cookie set; subsequent `/api/auth/session` call returns the user.
3. Hit `/api/trpc/health.ping` without a session cookie → 401. Hit it with the session cookie → 200.

**Common gotchas:**
- Better Auth and Fastify cookie plugins can fight over `Set-Cookie`. Verify cookies are set with the expected flags in production (`Secure`, `__Host-` prefix if used).
- The CSRF token must accompany state-changing requests; the tRPC client config in FEAT-15 needs to send it.
- A pre-handler that *fetches* the session for every request creates a DB round-trip per request — Better Auth typically reads from the cookie/JWT first; verify your config doesn't accidentally query the DB unnecessarily.

**Definition of done:**
- Tests cover: magic-link request creates a verification row; verification with a valid token creates a session; expired and reused tokens are rejected; `protectedProcedure` throws when called without a session; pre-handler lets `/api/auth/*` through.
- Commit: `feat(auth): integrate Better Auth with magic-link provider via Resend`
- Gate check: real email → click link → authenticated session works end-to-end against the local stack.

---

### FEAT-15 — Sign-in UI + verification + protected routing

> **Amended by DEC-114.** Sign-in now uses an emailed 8-digit code typed into the app (Better Auth `emailOTP`) instead of a magic link; read "magic link" below as "sign-in code". The `/auth/verify` route is gone.

**Goal:** Frontend flow — email entry → "magic link sent" confirmation; verification handler route extracts the token, calls Better Auth, redirects to the app; a TanStack Router protected layout that redirects unauthenticated users to sign-in.

**Estimate:** 2–3 hr. **Depends on:** FEAT-04, 14. **Enables:** all authenticated frontend views.

**Status:** Shipped 2026-06-03.

**Files:**
- `frontend/src/routes/sign-in.tsx`
- `frontend/src/routes/auth/verify.tsx` (or the path Better Auth's client expects)
- `frontend/src/routes/_authed.tsx` (protected layout)
- `frontend/src/lib/auth-client.ts` (Better Auth client)
- `frontend/src/lib/trpc.ts` (extended: send CSRF, handle 401)

**Acceptance criteria:**
- Sign-in page: email input with React Hook Form + Zod; submit calls Better Auth's `signIn.magicLink({ email })`
- After submit, page shows a "Check your email" confirmation
- Verification route consumes the token from the URL, completes sign-in, redirects to `/`
- `_authed` layout calls `useSession()`; redirects to `/sign-in` when unauthenticated
- tRPC client treats `UNAUTHORIZED` responses by redirecting to `/sign-in`
- Existing logged-in user visiting `/sign-in` is redirected to `/`

**Implementation notes:**
- Show the email input in a disabled state during the network call; expose any send error inline.
- Verification route should handle the failure cases (expired, used, invalid) with distinct messages.

**Manual verification:**
1. Open sign-in, enter an email, see confirmation.
2. Click the link in the email — land in the app, authenticated.
3. Open an incognito window, try a protected route — redirected to sign-in.
4. Tamper with the verification token URL — error displayed.

**Common gotchas:**
- TanStack Router's `beforeLoad` is the right hook for redirect logic; doing it in `useEffect` after render is a UX papercut and may flash protected content.
- The verification route should be reachable without auth itself — exempt it from the protected layout.

**Definition of done:**
- Tests cover: sign-in form validates email; protected layout redirects when no session; verification route renders the three failure states.
- Commit: `feat(auth): sign-in UI, magic-link verification, and protected routing`
- Gate check: full magic-link sign-in flow in a local browser — request → email → click → app.

---

### FEAT-16 — Profile settings (name + theme + ThemeProvider)

**Goal:** A profile/settings page where the user can update their `name` and `themePreference`; a `ThemeProvider` reads the preference from the session, applies a `dark` class to `<html>`, and respects `prefers-color-scheme` when set to `system`. `[DEC-TBD: themePreference persisted per-user in DB so it follows across devices]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-10, 15. **Enables:** FEAT-35 (account deletion adds to this page).

**Status:** Shipped 2026-06-08.

**Files:**
- `backend/src/trpc/routers/user.ts` (procedures: `getMe`, `updateProfile`)
- `frontend/src/routes/_authed/settings.tsx`
- `frontend/src/lib/theme-provider.tsx`
- `frontend/src/app.tsx` (wrap with `ThemeProvider`)
- `shared/src/schemas/user.ts` (Zod for profile update)

**Acceptance criteria:**
- `user.updateProfile` takes `{ name?: string, themePreference?: 'system' | 'light' | 'dark' }`, validates, updates the row
- Settings page shows current name (editable) and a theme radio/select with three options
- `ThemeProvider` applies/removes `dark` on `<html>` based on the resolved theme
- When `themePreference = 'system'`, the provider subscribes to `matchMedia('(prefers-color-scheme: dark)')` and updates live
- Theme persists across sessions and devices (read from the user row, not localStorage)
- Unauthenticated/initial-render falls back to `system`

**Implementation notes:**
- The `matchMedia` listener must be cleaned up on unmount.
- shadcn/ui components are dark-mode-aware via Tailwind's `dark:` variants — no extra config needed once the class is set.

**Manual verification:**
1. Toggle theme on desktop, sign in on another device — theme follows.
2. Set to `system`, change OS appearance — UI flips live.
3. Update name; refresh; new name persists.

**Common gotchas:**
- Flash of incorrect theme on initial paint: read the cached preference before React hydrates if avoidable, or accept a small flash and document.
- Don't ship a localStorage shadow of the preference — that contradicts the cross-device promise.

**Definition of done:**
- Tests cover: name update round-trips; themePreference round-trips; ThemeProvider applies the right class on each setting; `system` follows `prefers-color-scheme`.
- Commit: `feat(user): profile settings with name update and theme preference`
- Gate check: change theme to dark, refresh — page is dark; change name, refresh — new name shown.

---

## Phase 3 — Recipes & ingredients

### FEAT-17 — Ingredient CRUD + Dictionary view

**Goal:** tRPC procedures for ingredients (`list`, `create`, `update`, `delete`) and the Ingredient Dictionary view; deletion fails with `TRPCError({ code: 'CONFLICT', cause: { code: 'INGREDIENT_IN_USE' } })` if any recipe (including soft-deleted) references the ingredient. `[DEC-TBD: single enforced unit per ingredient as data invariant]` `[DEC-TBD: domain error codes attached via TRPCError.cause]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-11, 14, 16. **Enables:** FEAT-19, 21.

**Status:** Shipped 2026-06-08.

**Reuse note:** This is the first procedure file. It sets the patterns later procedures inherit: how Zod input schemas are organised in `/shared`, the shape of list responses, how `CURRENT_HOUSEHOLD_ID` scoping is applied, how domain errors attach to `TRPCError.cause`, and how the frontend's tRPC error link maps codes to UI. Spend the time to get these conventions right.

**Files:**
- `backend/src/trpc/routers/ingredients.ts`
- `shared/src/schemas/ingredients.ts`
- `frontend/src/routes/_authed/ingredients.tsx`
- `frontend/src/components/ingredient-form.tsx`
- `frontend/src/lib/trpc.ts` (extend the error link to surface domain codes)

**Acceptance criteria:**
- `list` returns all ingredients for the household, joined to category and default unit (denormalised for the dictionary view), ordered by name
- `create` validates: name non-empty, category exists, default unit exists, `is_plant` boolean, shelf life optional positive int
- `update` allows changing any field (subject to validation); old recipes pick up the change via FK reference
- `delete` returns `CONFLICT` with `INGREDIENT_IN_USE` cause if any row in `recipe_ingredients` references it (including soft-deleted recipes); otherwise hard-deletes
- Search by substring uses the `pg_trgm` GIN index on `lower(name)` (`ILIKE`)
- Dictionary view: list with search box, add-new dialog, edit dialog, delete with confirm; confirmation surfaces the `INGREDIENT_IN_USE` error gracefully

**Implementation notes:**
- Every query scopes by `CURRENT_HOUSEHOLD_ID` — set this pattern explicitly in the file's first procedure and reuse.
- The "in use" check is a single `EXISTS` query against `recipe_ingredients` joined to `recipes` (no `is_deleted` filter — soft-deleted recipes count).
- Zod schemas live in `/shared` and are imported by both the procedure and the form.

**Manual verification:**
1. Add an ingredient, edit it, search for it.
2. Use it in a recipe (after FEAT-21), attempt to delete → conflict surfaced in UI.
3. Soft-delete that recipe (after FEAT-20), attempt to delete the ingredient again → still conflicts.

**Common gotchas:**
- `ILIKE` without `lower()` + the trigram index will scan; both sides need to be lowered.
- Don't forget to scope listings by household; copying the pattern from one procedure to the next is how the scope discipline holds.

**Definition of done:**
- Tests cover: CRUD round-trip; unit enforcement at validation; `INGREDIENT_IN_USE` raised for active and soft-deleted recipe references; substring search returns expected matches.
- Commit: `feat(ingredients): CRUD procedures and dictionary view`
- Gate check: in the running app, add → edit → search → delete (succeeds when unused, fails when used) end-to-end.

---

### FEAT-18 — Cloudinary signed-upload procedure

**Goal:** A tRPC procedure that issues short-lived signed Cloudinary upload credentials with constrained presets (allowed formats, max size, fixed transformation). The browser uploads directly to Cloudinary; the backend never proxies binary data. `[DEC-TBD: direct browser → Cloudinary upload, no backend proxying]` `[DEC-TBD: orphaned uploads accepted as v1 debt]`

**Estimate:** 2 hr. **Depends on:** FEAT-14. **Enables:** FEAT-21.

**Status:** Shipped 2026-06-08.

**Files:**
- `backend/src/trpc/routers/uploads.ts`
- `backend/src/lib/cloudinary.ts` (signing helper)
- `shared/src/schemas/uploads.ts`
- Secrets: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_UPLOAD_PRESET` (or signed params)

**Acceptance criteria:**
- `uploads.getRecipeImageCredentials` returns `{ cloudName, apiKey, timestamp, signature, folder, allowedFormats, maxFileSize, transformation }` ready to be POSTed to Cloudinary's REST endpoint
- Signature is computed server-side with the API secret
- Signing parameters constrain: `allowed_formats: ['jpg','jpeg','png','webp']`, `max_file_size: 5_242_880` (5 MB), a fixed `eager` transformation
- Only authenticated users get credentials
- Credentials expire within a small window (e.g. 10 min via the `timestamp` parameter)

**Implementation notes:**
- The Cloudinary signature is `SHA1` over the alphabetised query string + API secret. Use Cloudinary's official SDK helper if available rather than rolling SHA1 by hand.
- Don't store anything server-side at this stage — the returned URL is saved on the recipe via `recipes.update` in FEAT-20.

**Manual verification:**
1. Call the procedure; receive credentials.
2. POST a file from `curl` to `https://api.cloudinary.com/v1_1/<cloud>/image/upload` using the credentials — upload succeeds and returns a `secure_url`.
3. POST a file exceeding 5 MB — rejected by Cloudinary.

**Common gotchas:**
- Storing the API secret in code or shipping it to the client. It belongs in `flyctl secrets`.
- The transformation pipeline is set at signing time; changing it later won't retroactively re-transform existing assets.

**Definition of done:**
- Tests cover: signature is computed deterministically for fixed inputs; the procedure refuses unauthenticated callers.
- Commit: `feat(uploads): Cloudinary signed-upload procedure for recipe images`
- Gate check: end-to-end manual upload from a test page or `curl` works against real Cloudinary.

---

### FEAT-19 — Recipe read procedures + browse view

**Goal:** Procedures: `recipes.list` (with filters: active/deleted, search, paged), `recipes.get` (by id, with method + ingredients + computed plant points + average rating + own rating), `recipes.search` (trigram); the Recipe Browse view (grid of cards). Filters out soft-deleted recipes from picker contexts; admin views (the dictionary's "deleted" tab) can opt in.

**Estimate:** 3–4 hr. **Depends on:** FEAT-11, 14. **Enables:** FEAT-21, 26, 31.

**Status:** Shipped 2026-06-13.

**Reuse note:** The recipe DTO shape defined here is consumed by the editor, the planner sidebar, the related-recipes UI, and the shopping list. Designing the shape once — including which fields are eager, which are lazy, what the plant-points field looks like — pays off for every downstream feature. Also define a `listForPicker` query option (or a flag) that filters soft-deleted recipes and (later) soft-deleted bases; this is the single sanctioned source of "what's pickable right now."

**Files:**
- `backend/src/trpc/routers/recipes.ts` (read procedures only at this stage)
- `shared/src/schemas/recipes.ts`
- `backend/src/lib/plant-points.ts` (recipe-level calculation, reused in FEAT-41)
- `frontend/src/routes/_authed/recipes/index.tsx`
- `frontend/src/components/recipe-card.tsx`

**Acceptance criteria:**
- `list` accepts `{ search?, includeDeleted?, includePickerHidden? }`; default returns non-deleted recipes the picker can use
- `get` returns the full recipe including ingredients (with prep type joined), method (ordered by step number), plant points (computed), source, image URL, macros, base/pair fields, and aggregates (avg rating, your rating)
- Trigram search is fast and case-insensitive
- Browse view: grid of cards, search box, no separate filters yet (delete/restore wired in FEAT-20)
- Plant-points calculation: `COUNT(DISTINCT ingredient_id) WHERE is_plant = true` at recipe level
- The `plant-points` helper is exported and importable by other routers (FEAT-41 will use it)

**Implementation notes:**
- Avoid N+1: `get` should fetch the recipe, its ingredients (with joined ingredient + prep type), its method, and aggregates in as few queries as the relational shape allows (typically 3–4).
- The "pickable" filter is the place to start the central pattern: a small `pickableRecipesQuery` helper that all subsequent picker UIs consume.

**Manual verification:**
1. Visit the recipes page; existing recipes show as cards.
2. Search by partial name; results filter correctly.
3. Click into a recipe (no editor yet — show a read view or stub) — full data loads.

**Common gotchas:**
- Lazily computing plant points on the frontend means duplicating logic in multiple places. Compute server-side.
- The trigram index won't help queries like `WHERE name ILIKE 'foo'` (no leading `%`); the v1 search assumes substring, so use `%foo%` and rely on the GIN.

**Definition of done:**
- Tests cover: `list` with and without `includeDeleted`; `get` returns the expected joined shape; plant-points calculation; trigram search ranking.
- Commit: `feat(recipes): read procedures and browse view`
- Gate check: load the recipes page with seeded data, see cards, click one, see the full read view.

---

### FEAT-20 — Recipe write procedures (create, update, replace, soft-delete, restore)

**Goal:** Procedures: `recipes.create`, `recipes.updateHeader` (partial), `recipes.replaceIngredients` (bulk replace), `recipes.replaceMethod` (bulk replace), `recipes.softDelete`, `recipes.restore`. Multi-statement saves wrapped in `withTransaction`. `[DEC-TBD: recipe edits propagate to past plans, no snapshotting]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-11, 14, 19. **Enables:** FEAT-21, 22, 23.

**Status:** Shipped 2026-06-13.

**Files:**
- `backend/src/trpc/routers/recipes.ts` (extends FEAT-19 file)
- `shared/src/schemas/recipes.ts` (extends)

**Acceptance criteria:**
- `create` validates inputs (name, baseServings ≥ 1, optional fields), inserts the row, returns the new id
- `updateHeader` accepts a partial subset of header fields; `name`, `description`, `image_url`, `base_servings`, macros, time fields, `source_id`, `source_url`
- `replaceIngredients` deletes the recipe's `recipe_ingredients` and inserts the new set inside a transaction; validates each row's unit against the ingredient's enforced unit
- `replaceMethod` deletes and re-inserts `recipe_method` rows in order inside a transaction
- `softDelete` sets `is_deleted = true`; `restore` clears it
- All writes scope by `CURRENT_HOUSEHOLD_ID`
- When `replaceIngredients` runs, the per-line `unit_id` must equal the ingredient's `default_unit_id` — otherwise `BAD_REQUEST`

**Implementation notes:**
- Bulk-replace is preferable to per-row diff at this scale and matches the editor's behaviour (every save sends the full list).
- Don't combine `updateHeader` with the bulk replaces — splitting lets the editor save header fields without round-tripping the entire ingredient list.
- The unit enforcement at the procedure boundary catches client-side mistakes; the form validation (FEAT-21) is the primary UX, but the boundary check is the integrity guarantee.

**Manual verification:**
1. Create a recipe via tRPC dev tools or a stub form.
2. Update its name; existing ingredients/method unaffected.
3. Replace its ingredient list; old rows gone, new rows present.
4. Try replacing with a unit mismatch — `BAD_REQUEST`.
5. Soft-delete; the read view still works (historical rendering); the list view hides it.

**Common gotchas:**
- Forgetting the transaction wrapper on bulk replaces leaves partial state if the second statement fails.

**Definition of done:**
- Tests cover: CRUD; partial header update only touches specified fields; bulk replace is transactional (failure rolls back); unit mismatch rejected; soft-delete/restore round-trip.
- Commit: `feat(recipes): write procedures with bulk-replace and soft-delete`
- Gate check: create-edit-delete-restore cycle works end-to-end via a probe; soft-deleted recipe still renders in a historical plan context (verifiable after FEAT-31).

---

### FEAT-21 — Recipe Editor UI

**Goal:** A form-driven recipe editor: image upload (Cloudinary direct), header fields, ingredient picker with per-line quantity and prep type, ordered method editor. Each section saves independently via the partial-update / bulk-replace procedures from FEAT-20. Built with RHF + Zod + shadcn/ui `Form` primitives.

**Estimate:** 4 hr. **Depends on:** FEAT-18, 19, 20. **Enables:** FEAT-22, 23.

**Status:** Shipped 2026-06-13.

**Reuse note:** The ingredient picker primitive built here is the same component (or a sibling) used by the slot editor's recipe picker (FEAT-31) and the base picker (FEAT-32). Build it as a generic combobox over a typeahead-search query, parameterised by the data source, not hardcoded to ingredients.

**Files:**
- `frontend/src/routes/_authed/recipes/$recipeId.edit.tsx`
- `frontend/src/routes/_authed/recipes/new.tsx`
- `frontend/src/components/recipe-editor/header-fields.tsx`
- `frontend/src/components/recipe-editor/ingredient-list.tsx`
- `frontend/src/components/recipe-editor/method-editor.tsx`
- `frontend/src/components/recipe-editor/image-uploader.tsx`
- `frontend/src/components/searchable-combobox.tsx` (reusable; consumed by the ingredient picker)
- `shared/src/schemas/recipes.ts` (reused)

**Acceptance criteria:**
- Editor loads existing recipe data (when editing) or starts blank (when creating)
- Header save submits `updateHeader` with only changed fields
- Ingredient list save submits `replaceIngredients`; each line has ingredient combobox, quantity input, optional prep-type select
- Method save submits `replaceMethod`; steps reorderable and addable/removable
- Image uploader: pick a file → request Cloudinary credentials → POST to Cloudinary → on success, save `image_url` via `updateHeader`
- Validation errors render inline (RHF + Zod)
- Successful section saves show a non-blocking toast and clear the section's dirty state

**Implementation notes:**
- Sections are independent forms. A user can save the header without touching ingredients.
- The combobox component takes a `searchQuery` function as a prop and renders a debounced typeahead; ingredient is the first consumer.
- The method editor needs reordering — `useFieldArray` + drag handles (or up/down buttons for accessibility) work fine; full DnD a11y not needed.

**Manual verification:**
1. New recipe: fill header → save → ingredients added → save → method → save → image uploaded → saved.
2. Edit existing recipe: change one field, save header only — confirms partial update.
3. Try saving an ingredient with the wrong unit (client validation should pre-empt; server backs it up).

**Common gotchas:**
- Cloudinary uploads must not block the rest of the form; show a progress indicator and don't disable other sections.
- RHF + Zod `zodResolver` doesn't auto-coerce types; `quantity` is `numeric` in DB; coerce on the form side.
- Re-fetching after save can cause input flicker if not handled carefully; rely on tRPC's optimistic update + `setQueryData` patterns.

**Definition of done:**
- Tests cover: header save, ingredient list save, method save, image upload happy path, validation surfacing.
- Commit: `feat(recipes): recipe editor UI with section-level saves`
- Gate check: create a brand-new recipe end-to-end from the UI, complete with image — appears on the browse page.

---

### FEAT-22 — Recipe draft autosave

**Goal:** The editor autosaves in-progress edits to `recipe_drafts` (debounced); loads any existing draft on open (keyed by `(user_id, recipe_id)`, with `recipe_id = NULL` for new recipes); clears the draft on successful save; clears on account deletion (handled in FEAT-35). `[DEC-TBD: server-side draft persistence over localStorage, for cross-device]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-11, 21. **Enables:** account-deletion cleanup (FEAT-35).

**Status:** Shipped 2026-06-13.

**Files:**
- `backend/src/trpc/routers/recipe-drafts.ts` (procedures: `upsert`, `getForRecipe`, `getNewDrafts`, `delete`)
- `shared/src/schemas/recipe-drafts.ts`
- `frontend/src/hooks/use-recipe-draft.ts`
- Editor components from FEAT-21 (extend to use the hook)

**Acceptance criteria:**
- `upsert` takes `{ recipeId: number | null, draftData: <jsonb shape> }`; inserts or updates the row keyed by `(user_id, recipe_id)`
- `getForRecipe` returns the draft if it exists; `null` otherwise
- Editor calls `upsert` debounced (~1 s) on any change
- On open, the editor loads draft data and merges it over server state, with a small notice that an unsaved draft exists (and a "discard draft" button)
- On successful save (`recipes.create` or `recipes.update*`), the draft is deleted in the same client flow
- A user can have multiple new-recipe drafts (Postgres NULL semantics on UNIQUE)
- Cross-device: a draft saved on phone is loaded on laptop for the same user

**Implementation notes:**
- The draft schema (`draftData` jsonb) is the union of editor fields; version it (`{ version: 1, fields: ... }`) so future shape changes are detectable.
- Debounce on the React side with a leading-edge silenced first call; cancel on unmount to avoid stale writes.
- "Discard draft" calls `delete` and re-fetches server state.

**Manual verification:**
1. Start editing a recipe; type without saving; reload the page — draft re-loads.
2. Same user signs in on another browser, opens the same recipe — draft re-loads.
3. Save the recipe — draft cleared.
4. Start two new recipes without saving — both drafts persist.

**Common gotchas:**
- Sending the full editor state on every keystroke is wasteful at scale, but at household scale it's fine; debounce is the optimisation.
- Versioned `draftData` matters when the editor's field set changes between deploys.

**Definition of done:**
- Tests cover: upsert behaviour, cross-device load (simulated by two sessions), delete on save, multiple new-recipe drafts allowed.
- Commit: `feat(recipes): server-side draft autosave with cross-device load`
- Gate check: in one browser, type a draft; in a second authenticated session, open the same recipe and see the draft.

---

### FEAT-23 — Serving-variation model + UI

> **Amended by DEC-87** — pairing (`paired_recipe_id`, its symmetry transaction,
> and the `paired_recipe_id` picker) was removed; "batch version" is renamed
> "serving variation". The surviving surface is `is_base` + `base_recipe_id`, the
> base picker, and the `setServingVariationFields` procedure. Pairing-specific
> criteria/notes below are struck-through history.

**Goal:** Surface and enforce `is_base` and `base_recipe_id` in the recipe editor (via `setServingVariationFields`); filter the base picker to recipes with `is_base = true`; hide soft-deleted bases from new picker contexts. `[DEC-TBD: serving variation cannot itself be a base (no nesting)]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-19, 20, 21. **Enables:** FEAT-30, 31, 33, 36 (aggregation traversal), 41 (plant-points traversal).

**Status:** Shipped 2026-06-14.

**Reuse note:** The "pickable recipes" filter helper from FEAT-19 gains an `isBase` parameter here. Keep one place that knows the rules of what's pickable; future picker contexts (recipe-bank, base picker, related picker) just pass different params.

**Files:**
- `backend/src/trpc/procedures/recipes.ts` (the `setServingVariationFields` procedure)
- `frontend/src/components/recipe-editor/serving-variation-fields.tsx`
- `frontend/src/components/recipe-editor/header-fields.tsx` (integrate `is_base` toggle)

**Acceptance criteria:**
- Editor exposes: `is_base` checkbox; `base_recipe_id` picker (visible only when this recipe is a serving-variation candidate — i.e. `is_base = false`; picker filtered to `is_base = true`)
- CHECK constraint from FEAT-11 enforces the XOR (`recipes_base_xor_variation`) and the self-reference ban
- Base picker hides soft-deleted bases; existing serving variations pointing to a now-deleted base are not surfaced in the recipe picker for new slot assignment (verified in FEAT-31)

**Implementation notes:**
- The picker filter helper takes `{ includeDeleted?, includePickerHidden?, isBase? }`.

**Manual verification:**
1. Mark a recipe as base; save; another recipe's base picker now offers it.
2. Point a serving variation at a base; reload — the base partner shows.
3. Soft-delete a base; the base picker no longer offers it; existing serving variations pointing to it still render but are filtered from new-slot picker.

**Common gotchas:**
- Soft-deleted base + active serving variation is the source of subtle bugs. The rule is: keep historical references intact, hide from *new* selection contexts.

**Definition of done:**
- Tests cover: `is_base = true` with `base_recipe_id` set is rejected at the DB; soft-deleted base hidden from new-slot picker; soft-deleted base remains visible in the historical recipe view.
- Commit: `feat(recipes): serving-variation model`
- Gate check: point a serving variation at a base; soft-delete the base; the base affordance hides from new pickers; the historical view still renders it.

---

### FEAT-24 — Recipe ratings

**Goal:** Each user can leave at most one rating (1–5) per recipe; recipe summaries show average; detail views additionally show the logged-in user's own rating.

**Estimate:** 2 hr. **Depends on:** FEAT-11, 19. **Enables:** none specifically; quality-of-life.

**Status:** Shipped 2026-06-14.

**Files:**
- `backend/src/trpc/routers/recipes.ts` (extend with `rate`, `unrate`)
- `frontend/src/components/recipe-rating.tsx`
- Update `recipes.get` and `recipes.list` to return average and own rating

**Acceptance criteria:**
- `rate({ recipeId, rating })` upserts the row keyed on `(recipe_id, user_id)`
- `unrate({ recipeId })` deletes the row
- `recipes.get` returns `{ averageRating: number | null, ownRating: number | null, ratingCount: number }`
- `recipes.list` returns at least `averageRating` and `ratingCount` per card
- UI: star widget on recipe detail; clicking a star sets the rating; clicking the current value clears it

**Implementation notes:**
- Average is recomputed at read time; no denormalisation.
- `recipe_ratings` already has `UNIQUE (recipe_id, user_id)` from FEAT-11.

**Manual verification:** rate, refresh, see average update; clear rating; sign in as a different user and see only your own rating reflected as "own".

**Common gotchas:**
- The "own rating" field requires the procedure to know the current user; reuse the protected-procedure context.

**Definition of done:**
- Tests cover: upsert, delete, average aggregation, own-rating per session.
- Commit: `feat(recipes): user ratings`
- Gate check: rate a recipe, see the average update on the browse page card.

---

### FEAT-25 — Recipe comments

**Goal:** Per-user comments on recipes, ordered newest-first, editable/deletable by author only; rendered as plain text (no markdown, no HTML); `[deleted user]` placeholder when author tombstoned. `[DEC-TBD: all user-generated text rendered as plain text, no rich text or markdown]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-11, 19. **Enables:** none specifically.

**Status:** Shipped 2026-06-14.

**Files:**
- `backend/src/trpc/routers/recipes.ts` (extend with `addComment`, `editComment`, `deleteComment`, `listComments`)
- `frontend/src/components/recipe-comments.tsx`

**Acceptance criteria:**
- `addComment` validates non-empty text, max length (e.g. 2000 chars), inserts a row
- `editComment` allowed only when `user_id` matches; updates `comment` and sets `last_updated_at`
- `deleteComment` allowed only when `user_id` matches; hard-deletes
- `listComments(recipeId)` returns newest-first, joined to the user's display name; null author renders as `[deleted user]`
- Comments rendered as plain text (no markdown parsing, no `dangerouslySetInnerHTML`)
- Edit and delete affordances hidden when the viewer is not the author

**Implementation notes:**
- React's text-content escaping is the XSS defence; do not add markdown or any HTML interpretation.
- The author-only authorisation lives at the procedure layer; the frontend hiding is UX, not security.

**Manual verification:**
1. Add a comment; edit it; delete it.
2. Sign in as another user; see the comment; can't edit or delete it.
3. Trigger tombstoning (after FEAT-35); the comment renders as `[deleted user]`.

**Common gotchas:**
- Long comments + many recipes: paginate if comment counts grow, but at household scale just return all newest-first.
- A user could try to send HTML in the text — fine because React escapes; but never accept it into a markdown parser later.

**Definition of done:**
- Tests cover: CRUD, author-only edit/delete, render-as-text on the backend (procedure returns string, not HTML), tombstoned user rendering.
- Commit: `feat(recipes): user comments`
- Gate check: add a comment, see it on the recipe detail; another browser sees it but can't edit.

---

### FEAT-26 — Related recipes

**Goal:** Manually-linked pairs of recipes, surfaced symmetrically on both, with no self-links and no duplicates; soft-deleted recipes hidden from related lists but kept in the table for historical rendering. `[DEC-TBD: related_recipes symmetric via composite PK with CHECK]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-11, 19. **Enables:** none specifically.

**Status:** Shipped 2026-06-15.

**Files:**
- `backend/src/trpc/routers/recipes.ts` (extend with `addRelated`, `removeRelated`, `listRelated`)
- `frontend/src/components/related-recipes.tsx`

**Acceptance criteria:**
- `addRelated({ recipeId, otherRecipeId })` inserts `(min, max)` ordering to satisfy the `recipe_one_id < recipe_two_id` CHECK
- `removeRelated` deletes the row regardless of which side was passed
- `listRelated(recipeId)` returns the other side of each pair; filters out soft-deleted recipes
- Self-link attempted → `BAD_REQUEST`
- Duplicate attempted → `CONFLICT` (PK violation translated to a clean error)
- UI: combobox to add a related recipe (reuses the searchable combobox); list of chips with remove; chips link to detail

**Implementation notes:**
- DB enforces symmetry. The procedure just normalises ordering.
- The combobox excludes the current recipe and already-related recipes from suggestions.

**Manual verification:**
1. From recipe A, link to recipe B; from recipe B, see A in the related list.
2. Try to link A to itself — error surfaced.
3. Soft-delete B; A's related list no longer shows B; restore B; B reappears.

**Common gotchas:**
- The "exclude already-linked" client list goes stale on add; use TanStack Query invalidation.

**Definition of done:**
- Tests cover: add/remove round-trip, self-link rejection, duplicate rejection, soft-deleted exclusion from listing.
- Commit: `feat(recipes): related recipe links`
- Gate check: link two recipes from one detail page, navigate to the other, see the reverse link.

---

## Phase 4 — Meal planner

### FEAT-27 — Plan procedures: create, list, get, delete (with auto slot generation and overlap rule)

**Goal:** Procedures `plans.create`, `plans.list`, `plans.get`, `plans.delete`. `create` auto-generates one `empty` slot per (date × occasion) inside a transaction and rejects overlap with any plan whose `endDate >= today`. Plans are hard-deleted (see DEC-82); the FK cascade on `meal_plan_slots.plan_id` and `shopping_list_items.plan_id` cleans up dependent rows.

**Estimate:** 3 hr. **Depends on:** FEAT-12, 14. **Enables:** FEAT-28, 29, 30, 31.

**Status:** Shipped 2026-06-15.

**Reuse note:** A `dateUtils` module centralises "today in Europe/London" semantics — first appears here, reused by shelf-life (FEAT-37). The overlap rule and timezone choice are now codified in DEC-38 and DEC-33.

**Files:**
- `backend/src/trpc/procedures/plans.ts`
- `shared/src/schemas/plans.ts`
- `backend/src/lib/date-utils.ts` (`todayInLondon()`, `eachDateInRange`, `daysBetween`, `parseCivilDate`, `formatCivilDate`)
- `backend/src/lib/slot-generation.ts` (`generateEmptySlotsForRange(planId, start, end, occasionIds)`)
- `backend/src/db/schema/meal-plans.ts` (no `name` column; see DEC-83 — date range is the identifier)

**Acceptance criteria:**
- `create({ startDate, endDate })` validates start ≤ end; rejects with `CONFLICT` (`cause.code = 'PLAN_DATE_OVERLAP'`) if any plan with `endDate >= today` overlaps the range; rejects with `BAD_REQUEST` (`cause.code = 'PLAN_RANGE_TOO_LONG'`) if the range exceeds `PLAN_MAX_RANGE_DAYS` (14)
- On accept, inserts the plan and generates empty slots for every (date × meal occasion) inside a `withTransaction`
- `list({ status: 'active' | 'past' | 'future' | 'all' })` filters per `todayInLondon()`: active = `today BETWEEN startDate AND endDate` (inclusive), past = `endDate < today`, future = `startDate > today`
- `get(planId)` returns the plan + all slots, including the joined recipe sub-shape on assigned slots (rendering soft-deleted recipes — DEC-21)
- `delete(planId)` hard-deletes the plan; FK cascade removes slots and shopping-list items
- Overlap is checked against past-plan-exempt rows only (`endDate >= today`); cross-household plans are excluded

**Implementation notes:**
- The overlap query: `WHERE household_id = CURRENT_HOUSEHOLD_ID AND end_date >= :today AND NOT (end_date < :new_start OR start_date > :new_end)`. Inclusive-boundary semantics: a plan ending on D blocks a new plan starting on D.
- Slot generation: expand the range to dates × occasion ids; bulk insert via Drizzle.
- `todayInLondon()` returns a `Date` at UTC midnight whose UTC year/month/day match the Europe/London civil day, so it compares directly against the `date`-typed columns.

**Manual verification:**
1. Create a plan from today to today+6; observe slots auto-generated (14 slots for 2 occasions).
2. Try creating an overlapping plan — `CONFLICT`.
3. Create a fully-past plan (or wait till one becomes past) — allowed (overlap exempt for past).
4. Delete a plan; create one overlapping its range — allowed.

**Common gotchas:**
- "Today" computed from server clock without timezone awareness will drift around midnight; always go through `dateUtils`.
- The bulk insert for slots can hit parameter limits if the range is huge — `PLAN_MAX_RANGE_DAYS = 14` clamps this well below any limit.

**Definition of done:**
- Tests cover: slot generation count and contents; overlap rejection on active plans (with inclusive boundary); past-plan exemption; cross-household isolation; status filter buckets correctly around midnight; soft-deleted-recipe rendering on `get`; delete cascade on slots; same-range create after delete.
- Commit: `feat(plans): create, list, get, delete with auto slot generation and overlap rule`
- Gate check: create a plan via probe; query `meal_plan_slots` to see 2 × N empty slots.

---

### FEAT-28 — Plan date-range edits (shrink and extend)

**Goal:** `plans.updateRange({ planId, startDate, endDate })`. Shrinking deletes out-of-range slots (after the UI confirms); extending generates new empty slots for the added dates. Both happen in a transaction. Overlap re-checked.

**Estimate:** 2–3 hr. **Depends on:** FEAT-27. **Enables:** FEAT-31 (UI), FEAT-34.

**Status:** Shipped 2026-06-15.

**Files:**
- `backend/src/trpc/routers/plans.ts` (extend)
- `shared/src/schemas/plans.ts` (extend)

**Acceptance criteria:**
- `updateRange` re-runs overlap validation (excluding this plan)
- If new range is a strict superset, generate empty slots for the added dates
- If new range shrinks on either side, delete slots whose date falls outside the new range (in the same transaction)
- Mixed (shrink one side, extend the other) handled in a single transaction
- Returns the updated plan with its now-current slots
- Reject if any not-yet-confirmed loss of assigned slots — i.e. the procedure requires `{ confirmDestructive: true }` if the shrink would delete a non-empty slot; without confirmation, returns `BAD_REQUEST` with the list of slots that would be lost in `cause`

**Implementation notes:**
- Querying "slots that would be lost" before the transaction starts means a separate read; for household scale this is fine.
- The confirmation lives in the procedure contract because the UI button (FEAT-31) must show what will be deleted.

**Manual verification:**
1. Extend a plan by 3 days — new empty slots appear.
2. Shrink a plan with an empty slot on the deleted day — succeeds.
3. Shrink past an assigned slot without `confirmDestructive` — error with the slot list; pass `confirmDestructive: true` — succeeds and the slot is gone.

**Common gotchas:**
- A partial extend + shrink in the same call could mistakenly delete the new days if implemented as "delete old, regen all" rather than "compute the symmetric diff." Implement as a diff.
- Don't forget overlap re-check; the user might extend into another plan.

**Definition of done:**
- Tests cover: pure extend; pure shrink; mixed; overlap re-check; destructive-confirm gating.
- Commit: `feat(plans): date-range edits with shrink-confirm and extend-generation`
- Gate check: extend then shrink a plan; slot count adjusts correctly each time.

---

### FEAT-29 — Plan duplication

**Goal:** `plans.duplicate({ planId, newStartDate })` copies the plan's slot assignments to a new plan that inherits the original's duration exactly, anchored on the new start date.

**Estimate:** 2 hr. **Depends on:** FEAT-27. **Enables:** none specifically.

**Status:** Shipped 2026-06-15.

**Files:**
- `backend/src/trpc/routers/plans.ts` (extend)
- `shared/src/schemas/plans.ts` (extend)

**Acceptance criteria:**
- Duration = source `endDate - startDate` (inclusive)
- New plan's `endDate = newStartDate + duration`
- Overlap rule applies (CONFLICT if it would overlap an active plan)
- All slot assignments copied: `slot_type`, `recipe_id`, `number_of_servings`, `chef_user_id`, `comment`, `cooks_base_recipe_id`, `cooks_base_servings`
- Wrapped in a transaction
- Slots' dates remapped by offset (`new_date = source_date + (newStartDate - sourceStartDate)`)
- Returns the new plan id

**Implementation notes:**
- This is the cleanest way to test the transaction helper, since failure mid-copy must leave no orphan plan.
- Plans have no `name` (DEC-83); the duplicate is identified by its new date range.

**Manual verification:**
1. Duplicate a plan to a fresh future date — new plan with identical slot pattern offset by the date delta.
2. Duplicate into an overlapping range — `CONFLICT`.

**Common gotchas:**
- Slot `chef_user_id` may reference a user who has since been tombstoned (FEAT-35); copying NULL is fine — handle gracefully.

**Definition of done:**
- Tests cover: assignment fidelity, date offset correctness, overlap rejection, transaction rollback on synthetic failure.
- Commit: `feat(plans): duplicate plan with date-shifted slot copy`
- Gate check: duplicate a populated plan; new plan shows identical assignments offset by the date delta.

---

### FEAT-30 — Slot procedures (assign, set state, clear, edit) — recipe only

> **Amended by DEC-89.** Slots no longer carry `recipe_id`/`number_of_servings`;
> dishes live in `meal_plan_slot_items` and `slots.update` takes an `items` list
> (full-replace). The status↔items coupling (`recipe` iff ≥1 eat item) is
> app-enforced.

**Goal:** `slots.update({ slotId, slot_type, recipe_id?, number_of_servings?, chef_user_id?, comment? })` covers all five states. Validates: `slot_type='recipe'` requires `recipe_id` + `number_of_servings > 0`; non-recipe states clear `recipe_id` and `number_of_servings`. Base-cook fields (`cooks_base_recipe_id`, `cooks_base_servings`) added in FEAT-32 — leave the columns null here.

**Estimate:** 2 hr. **Depends on:** FEAT-12, 19, 27. **Enables:** FEAT-31, 32.

**Status:** Shipped 2026-06-15.

**Files:**
- `backend/src/trpc/routers/slots.ts`
- `shared/src/schemas/slots.ts`

**Acceptance criteria:**
- `update` validates the slot-type ↔ recipe pairing
- Switching from `recipe` to non-recipe nulls `recipe_id` and `number_of_servings`
- `recipe_id` must reference a non-deleted recipe at assignment time (deleted recipes can remain on existing slots — historical render)
- `chef_user_id` must be a valid user
- Validation that `recipe.householdId === CURRENT_HOUSEHOLD_ID`

**Implementation notes:**
- The procedure is one endpoint covering all slot state transitions; UI calls it with whichever fields apply.
- Don't allow setting `slot_type='recipe'` with a soft-deleted recipe; do allow editing servings on a slot whose recipe became soft-deleted (rare, but coherent).

**Manual verification:**
1. Assign a recipe to a slot via probe; verify columns.
2. Switch to `eat_out` — recipe fields cleared.
3. Try assigning a soft-deleted recipe — `BAD_REQUEST`.

**Common gotchas:**
- The CHECK on the table already enforces the recipe ↔ recipe_id link; the procedure should preempt with a clean error rather than letting the DB throw.

**Definition of done:**
- Tests cover: all five state transitions; recipe-id ↔ slot-type coherence; soft-deleted recipe rejection on new assignment; soft-deleted recipe acceptance on edit-in-place.
- Commit: `feat(slots): update procedure for all slot state transitions`
- Gate check: cycle a slot through all five states via probe; observed columns match each state.

---

### FEAT-31 — Meal Planner UI: Recipe Bank sidebar + Grid + click-to-assign

> **Amended by DEC-84 (2026-09-29).** Bank click-to-assign (tap a recipe, then
> tap a slot) was removed; the bank assigns by drag only (FEAT-40). Tapping any
> slot opens the slot editor. Live dish names on the slot card link to the
> recipe detail page.

**Goal:** The planner view — a sidebar of recipe cards (the Bank) and a grid of slots by (date × occasion). Click-to-assign interaction: tap a recipe to select; tap a slot to assign. Tap an assigned slot to open the slot editor (servings, change recipe, clear, set state to non-recipe, chef, comment). Optimistic updates via TanStack Query. Date range in TanStack Router search params. `[DEC-TBD: click-to-assign interaction model]` `[DEC-TBD: date range in URL search params for shareable views]` `[DEC-TBD: last-write-wins on slot assignments]`

**Estimate:** 4 hr. **Depends on:** FEAT-19, 27, 28, 30. **Enables:** FEAT-32, 33, 34.

**Status:** Shipped 2026-06-15.

**Reuse note:** The optimistic-update pattern lands first here. Establish a small `useOptimisticSlotUpdate` hook that other slot-related mutations can compose. The recipe-bank's filter (use the picker helper from FEAT-19) is the same machinery the slot editor's recipe picker reuses.

**Files:**
- `frontend/src/routes/_authed/plans/$planId.tsx`
- `frontend/src/components/planner/recipe-bank.tsx`
- `frontend/src/components/planner/planner-grid.tsx`
- `frontend/src/components/planner/slot-cell.tsx`
- `frontend/src/components/planner/slot-editor-sheet.tsx`
- `frontend/src/hooks/use-optimistic-slot-update.ts`

**Acceptance criteria:**
- Plan URL is `/plans/$planId?start=YYYY-MM-DD&end=YYYY-MM-DD` (start/end optional, default to plan range)
- Recipe Bank: scrollable column of compact cards; clicking a card selects it (visual selection state)
- Selected recipe + click on empty slot → assignment (slot updates immediately; mutation rolls back on error)
- Click on an assigned slot → editor sheet opens (mobile-friendly bottom sheet)
- Editor exposes: change recipe (combobox), number of servings (with default = recipe.baseServings), slot type (radio: recipe / eat_out / takeaway / leftovers / empty), chef (select from household users), comment (textarea)
- Clear button on the editor returns the slot to empty
- Recipe Bank filters out soft-deleted recipes and serving variations whose base is soft-deleted (the pickable helper)
- Touch-first: the slot editor works one-handed on a phone; the recipe bank is scrollable above the grid on small screens

**Implementation notes:**
- Optimistic updates use TanStack Query's `onMutate`/`onError`/`onSettled` pattern; the hook centralises rollback logic.
- The slot-editor sheet (shadcn `Sheet` or `Drawer`) closes on save; toast surfaces errors.
- TanStack Router search-param schema validates the dates.

**Manual verification:**
1. Open a plan; assign a recipe to a slot via tap-tap.
2. Tap the assigned slot; edit servings; save.
3. Change to `eat_out`; recipe cleared visually and in DB.
4. Soft-delete a recipe in another tab; refresh — recipe gone from bank; historical assignment still rendered on the slot.

**Common gotchas:**
- Optimistic update + concurrent edits + LWW: a stale optimistic state can flicker if the server returns a newer state. Accept reconciliation via `setQueryData` from server response.
- The bottom-sheet pattern on iOS Safari can fight with viewport height — test on a real device.

**Definition of done:**
- Tests cover: click-to-assign updates the slot; slot-editor saves servings/recipe/state/chef/comment; pickable filter excludes soft-deleted and serving-variation-of-deleted-base; optimistic rollback on simulated error.
- Commit: `feat(planner): recipe bank, grid, and click-to-assign with optimistic updates`
- Gate check: assign three recipes to three slots, edit one, clear one — DB rows reflect the UI state.

---

### FEAT-32 — Base cooking on slots: model fields, editor, card rendering, soft warning

> **Amended by DEC-88 (2026-06-28).** The base cook moved out of the slot editor
> into its **own modal** (`base-cook-sheet.tsx`), reached from a **second
> affordance on the slot card** (the base line / "+ base" chip) — separate from
> the Meal editor (cross-cutting #14). The modal auto-offers the meal's relevant
> base (variation → its base; a base eaten directly → itself). The soft "no base
> supply" warning is upgraded to a **consumption balance**: cooked base is a pool
> meals draw down 1:1, walked cook-before-eat; a slot warns when it runs the
> balance negative ("short by N"), and the modal shows the remaining base.
> Planning-only — no shopping / plant-points effect.

> **Superseded by DEC-89.** `cooks_base_recipe_id`/`cooks_base_servings` are gone;
> a base cook is a `cook_ahead` item in `meal_plan_slot_items` (the base modal
> edits the list of `cook_ahead` items). The consumption balance now reads items.

**Goal:** Surface `cooks_base_recipe_id` / `cooks_base_servings` in the slot editor and on the slot card; pre-suggest the meal's `base_recipe_id` when the meal is a serving-variation; soft warning when a serving-variation meal has no base supply earlier in the plan or in the same slot. `[DEC-TBD: cooked base decoupled from meal's referenced base, can be different]` `[DEC-TBD: soft warning only — doesn't block save]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-23, 30, 31. **Enables:** FEAT-36 (aggregation), FEAT-41 (plant-points).

**Status:** Shipped 2026-06-17.

**Reuse note:** The base-supply check logic ("does this serving-variation meal have a base cooked earlier or here?") will be reused by aggregation (FEAT-36) and plant-points (FEAT-41) — though for different purposes. Factor it as a query over the plan's slots, then consume it in the planner UI here.

**Files:**
- `backend/src/trpc/routers/slots.ts` (extend `update` with base-cook fields + application-level `is_base = true` validation)
- `backend/src/lib/serving-variation-supply.ts` (`hasBaseSupply(planId, slotId, baseRecipeId)` → returns boolean + earliest-cook-slot reference)
- `frontend/src/components/planner/slot-editor-sheet.tsx` (extend)
- `frontend/src/components/planner/slot-cell.tsx` (extend: render two lines when base-cook present)
- `frontend/src/components/planner/serving-variation-warning.tsx`

**Acceptance criteria:**
- Slot editor: "What are you eating?" combobox (any pickable recipe); "Cooking a base for batch use?" combobox (optional; filtered to `is_base = true`); servings input for the base cook (required when base cook set). The base-cook section is shown on **every slot type** — recipe, eat-out, takeaway, leftovers, empty — because cooking a base is decoupled from what the slot eats (DEC-24); only the pre-suggestion below is variation-specific.
- If the eating recipe is a serving-variation (has `base_recipe_id`), the base picker pre-suggests that base (user can override or clear)
- DB joint-set CHECK already enforces both fields set or both null; UI mirrors the constraint
- Server-side procedure rejects `cooks_base_recipe_id` referring to a non-`is_base` recipe
- Soft warning shown on the slot card and in the editor when a serving-variation meal lacks base supply (no earlier slot or same slot cooking the meal's base)
- Soft warning is non-blocking — save proceeds
- Slot card renders two lines: "Meal: X (×N)" and "Cook base: Y (×M)" when base-cook is set

**Implementation notes:**
- `hasBaseSupply`: SQL that asks "is there any slot in this plan with `cooks_base_recipe_id = ?` whose date ≤ current slot's date and (date < current OR same slot.id)?"
- "Earlier" is "any date strictly before this slot's date, or same date with the same or earlier occasion ordinal" — define an occasion ordering once (Lunch < Dinner).

**Manual verification:**
1. Open a slot whose meal is a serving-variation; base picker pre-suggests the linked base; set servings → save.
2. Pick a non-`is_base` recipe in the base picker — disallowed (filtered out at the picker; procedure rejects defence-in-depth).
3. Assign a serving-variation meal without any earlier base cook → soft warning visible.
4. Add a base cook on an earlier slot → warning clears on re-render.

**Common gotchas:**
- Pre-suggesting must not auto-set; it's a hint. Users sometimes cook the base elsewhere or substitute.
- Occasion ordering (Lunch < Dinner) is hardcoded today; if a future occasion (breakfast?) is added, the ordering needs an explicit column.

**Definition of done:**
- Tests cover: base-cook fields round-trip; `is_base = true` constraint at procedure layer; pre-suggestion logic; soft-warning logic across plan boundaries.
- Commit: `feat(planner): base cooking on slots with serving-variation warning`
- Gate check: create a plan with a serving-variation meal in one slot and the corresponding base cook in an earlier slot — slot cards render both lines; warning absent.

---

### FEAT-33 — Pair switch UI (full ↔ batch toggle on slot) — **REMOVED (DEC-87)**

**Status:** Removed by DEC-87.

> **Removed by DEC-87.** This feature depended on `paired_recipe_id`, which has
> been dropped. There is no full↔batch slot toggle; to change a slot's recipe the
> user re-picks it in the slot editor. `pair-switch-button.tsx` is deleted.
> Retained as a numbered placeholder so downstream FEAT numbering is stable.

---

### FEAT-34 — Plan list / browse view

**Goal:** A page listing the household's plans, filterable by status (active / past / future / all), with quick actions: open, duplicate, soft-delete. Also the entry point for the "new plan" flow.

**Estimate:** 2 hr. **Depends on:** FEAT-27, 28, 29. **Enables:** none specifically.

**Status:** Shipped 2026-06-18.

**Files:**
- `frontend/src/routes/_authed/plans/index.tsx`
- `frontend/src/components/planner/plan-list-card.tsx`
- `frontend/src/components/planner/new-plan-dialog.tsx`

**Acceptance criteria:**
- Status filter (radio or tabs): active / past / future / all (default: active)
- New-plan dialog: start date, end date; calls `plans.create`; on success, navigates to the new plan
- Plan card: date range, slot-fill summary (e.g. "12/14 slots assigned"); actions: open, duplicate, delete
- Duplicate action opens a small dialog asking for the new start date and name
- Soft-delete prompts a confirm

**Implementation notes:**
- The slot-fill summary requires a small read (count of non-empty slots per plan); add it to `plans.list` to avoid N+1.
- Optimistic updates on soft-delete with rollback on failure.

**Manual verification:**
1. Create three plans across past / active / future; filters show the right ones.
2. Duplicate an active plan to a future start date.
3. Soft-delete a plan; switch filter to All; see all of them.

**Common gotchas:**
- "Past" filter around midnight depends on `todayInLondon()`. Don't re-implement.

**Definition of done:**
- Tests cover: filter buckets; new-plan dialog validates; duplicate dialog wires through.
- Commit: `feat(planner): plan list and browse with status filters`
- Gate check: cover all three actions (open, duplicate, delete) from the list.

---

### FEAT-35 — Account deletion with tombstoning sequence

**Goal:** A "Delete my account" action on the settings page that runs the seven-step tombstoning sequence in a transaction: delete `recipe_ratings` rows, NULL `recipe_comments.userId`, NULL `recipes.addedByUserId`, NULL `meal_plans.createdByUserId`, NULL `meal_plan_slots.chefUserId`, delete `recipe_drafts` rows, delete the user row; then sign out. `[DEC-TBD: account deletion as tombstoning, not cascade — preserves household data]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-16, 11, 12, 22. **Enables:** none specifically; closes the account-management loop.

**Status:** Shipped 2026-06-18.

**Files:**
- `backend/src/trpc/routers/user.ts` (extend with `deleteAccount`)
- `frontend/src/routes/_authed/settings.tsx` (extend with delete section)
- `frontend/src/components/danger-confirm-dialog.tsx`

**Acceptance criteria:**
- `deleteAccount` runs all seven steps inside one `withTransaction`
- After commit, the procedure signs out the session
- Settings page has a "Danger zone" section with a confirm dialog requiring the user to type their email to enable the button
- Pre-deletion summary: shows count of comments, recipes, plans that will be tombstoned (informational)
- After deletion, the user is redirected to `/sign-in` with a "Your account has been deleted" message

**Implementation notes:**
- Order matters: drafts and ratings are hard-deleted first to clear FKs that point to the user with `ON DELETE RESTRICT`; the rest set NULL; finally the user row is deleted.
- Better Auth's session/account/verification rows for this user may need cleanup; verify the library's deletion helper handles it, or include it in the transaction.
- The confirm dialog with email-typed gating is a small but worthwhile friction layer.

**Manual verification:**
1. Sign in as a user; ensure they have at least one rating, one comment, one recipe, one plan, one draft.
2. Trigger delete; counts in the pre-summary are correct.
3. After deletion: the user row gone; the comment renders as `[deleted user]`; the recipe row remains with NULL author; the plan remains.

**Common gotchas:**
- Better Auth's tables: don't forget to delete `sessions` and `accounts` for the user — otherwise stale rows linger. The simplest path is calling the library's `deleteUser` helper *inside* the same transaction, or running an explicit DELETE per Better Auth's schema.
- Running this with no transaction is dangerous; partial state could leave a user row but no ratings/comments tombstoned.

**Definition of done:**
- Tests cover: each of the seven steps executes; failure mid-sequence rolls back; comments/recipes/plans render with the `[deleted user]` shape after; Better Auth tables for the user are cleared.
- Commit: `feat(user): account deletion with tombstoning sequence`
- Gate check: delete a test account; query DB tables to confirm the exact tombstoning pattern.

---

## Phase 5 — Shopping list

### FEAT-36 — Shopping list aggregation procedure

**Goal:** `shopping.getForPlan(planId)` returns ingredient lines grouped by category, with totals scaled by `qty × (slotServings / baseServings)`. Adds base-cook contributions from any slot with `cooks_base_recipe_id` set. Excludes non-recipe slot types from meal-recipe totals. Serving-variation meals contribute only their accompaniment ingredients; the base ingredients come from the base-cook contribution. `[DEC-TBD: shopping list aggregation math, serving-variation-no-double-count rule]`

**Estimate:** 4 hr. **Depends on:** FEAT-19, 27, 30, 32. **Enables:** FEAT-37, 38, 39.

**Status:** Shipped 2026-06-18.

**Reuse note:** The procedure's output DTO (lines with `ingredient`, `category`, `totalQuantity`, `contributingSlots[]`) is consumed by the UI (FEAT-38) and the shelf-life logic (FEAT-37). Design the DTO once, including the `contributingSlots` shape (slot id, recipe name, date, scaled quantity) — both consumers need it.

**Files:**
- `backend/src/trpc/routers/shopping.ts`
- `backend/src/lib/shopping-aggregation.ts` (the math, isolated for testability)
- `shared/src/schemas/shopping.ts`

**Acceptance criteria:**
- Joins: `meal_plan_slots` → `recipes` (the eating recipe) → `recipe_ingredients` → `ingredients` → `ingredient_categories`
- Scaling: each ingredient line contributes `recipe_ingredient.quantity × (slot.number_of_servings / recipe.base_servings)`
- Non-recipe slot types contribute nothing from the meal recipe
- Base-cook contribution: for each slot with `cooks_base_recipe_id` set, add the base recipe's ingredients scaled by `slot.cooks_base_servings / base_recipe.base_servings`
- Serving-variation meals (meal recipe's `base_recipe_id` is set): include only the meal recipe's own ingredients; the base is supplied via a `cooks_base_*` slot somewhere
- Same ingredient appearing on multiple lines of the same recipe (e.g. "onion sliced" + "onion diced") aggregates as a single total
- Output grouped by `ingredient_categories.name`, ordered by category then ingredient name
- Output includes per-line `contributingSlots: [{ slotId, recipeName, date, scaledQuantity }]`

**Implementation notes:**
- Do the aggregation in one round-trip if possible: a CTE union of (meal-recipe contributions) and (base-cook contributions), then sum by ingredient.
- Keep the math in a pure helper that takes raw rows and produces the DTO — makes unit testing trivial.
- Watch for rounding: use Postgres `numeric(10,3)` arithmetic; the final UI may render at 2 decimals but the DB math stays at 3.

**Manual verification:**
1. Create a plan with: one full recipe, one serving-variation recipe whose base is cooked in another slot, one eat-out slot.
2. Generate the shopping list; verify totals manually for one ingredient.
3. Confirm the serving-variation meal contributes only its accompaniments; the base ingredients show up via the base-cook contribution; no double-count.

**Common gotchas:**
- A recipe with duplicate ingredient lines (onion sliced + onion diced) must sum into one ingredient line. The aggregation is by `ingredient_id`, not by `recipe_ingredient_id`.
- If a slot's `cooks_base_recipe_id` points to a deleted recipe — shouldn't happen because of `ON DELETE RESTRICT`, but if it does, surface as an error rather than silent omission.
- Floating-point drift: keep Decimal/`numeric` arithmetic; avoid converting to JS `number` before final aggregation.

**Definition of done:**
- Tests cover: simple plan totals; mixed recipe and non-recipe slots; duplicate ingredient lines summed; serving-variation meal contributing accompaniments only; base-cook contribution; combined "serving-variation meal + base cook in same plan" with no double-count; many-recipes-one-ingredient aggregation.
- Commit: `feat(shopping): aggregation procedure with base-cook contributions`
- Gate check: a hand-computed plan's totals match the procedure output line-for-line.

---

### FEAT-37 — Shelf-life warnings

**Goal:** For each ingredient on the shopping list, if any contributing slot's date is later than `(planStart + shelfLifeDays)`, flag it and surface the latest-needed date. `[DEC-TBD: single-shop assumption, shopping on plan start date]`

**Estimate:** 1–2 hr. **Depends on:** FEAT-36. **Enables:** FEAT-38.

**Status:** Shipped 2026-06-18.

**Files:**
- `backend/src/lib/shopping-aggregation.ts` (extend)
- `shared/src/schemas/shopping.ts` (extend)

**Acceptance criteria:**
- Each shopping-list line carries `shelfLifeWarning?: { latestNeededDate: string, daysOverflow: number }`
- Warning fires only if the ingredient's `average_shelf_life_days` is set AND any contributing slot date > `planStart + shelfLifeDays`
- `latestNeededDate` is the maximum contributing-slot date
- If no slot exceeds shelf life, the field is absent

**Implementation notes:**
- Compute alongside the aggregation; one extra pass over the aggregated lines.
- Use the `dateUtils` from FEAT-27.

**Manual verification:**
1. Set an ingredient's shelf life to 3 days; use it in a slot 5 days into the plan; verify the warning surfaces with the right `latestNeededDate`.
2. Remove the shelf-life value; warning disappears.

**Common gotchas:**
- Inclusive vs exclusive boundary: a 3-day shelf life with usage on day 3 — does that fit? Pick a definition and document (suggested: usage strictly later than `planStart + shelfLifeDays` warns; usage on the boundary does not).

**Definition of done:**
- Tests cover: warning fires past boundary; absent at/before boundary; absent when shelf life is null; `latestNeededDate` correctness with multiple contributing slots.
- Commit: `feat(shopping): shelf-life warnings with latest-needed date`
- Gate check: a plan with a short-shelf-life ingredient used late shows the warning end-to-end.

---

### FEAT-38 — Check-state procedures with lazy-create and quantity-bound reset

**Goal:** `shopping.toggleChecked({ planId, ingredientId, isChecked })`. The first `getForPlan` call for a plan lazily creates `shopping_list_items` rows for that plan's current ingredient set; subsequent calls reuse them. On every aggregation, if a line's current total differs from the total recorded at last check, that line's `is_checked` resets to false. `[DEC-TBD: lazy-create shopping_list_items]` `[DEC-TBD: quantity-bound check-state reset]`

**Estimate:** 3 hr. **Depends on:** FEAT-36. **Enables:** FEAT-39, FEAT-43.

**Status:** Shipped 2026-06-18.

**Files:**
- `backend/src/trpc/routers/shopping.ts` (extend)
- `backend/src/lib/shopping-aggregation.ts` (extend with quantity tracking)
- `shopping_list_items` table needs an extra column for "last-checked quantity" — adjust schema (FEAT-12 left it minimal). Note: this is a small additive migration here, not a re-do.

**Acceptance criteria:**
- First `getForPlan(planId)` reads existing `shopping_list_items` rows; for any aggregated ingredient missing a row, inserts one (`is_checked = false`, `lastCheckedQuantity = NULL`)
- Aggregated lines whose `current total != lastCheckedQuantity` (when `is_checked = true`) reset to `is_checked = false`
- `toggleChecked` updates `is_checked` and, when set to true, stores `lastCheckedQuantity = currentTotal`
- The output of `getForPlan` returns the post-reset state
- Schema migration adds `last_checked_quantity numeric(10,3) NULL` to `shopping_list_items`

**Implementation notes:**
- The reset runs *inside* `getForPlan` as part of the aggregation flow — the read also writes if there's a change. Use a transaction.
- Alternatively, store the snapshot via the `toggleChecked` call and detect mismatch on read — same result, slightly different ergonomics.

**Manual verification:**
1. Generate a shopping list; check off a few items.
2. Edit a slot's servings to change a checked ingredient's total; reload the shopping list — that line is unchecked again, others remain checked.
3. Change a serving count back; line stays unchecked (reset is one-way per change).

**Common gotchas:**
- Equality comparison on `numeric` requires exact match; rounding to a fixed scale (3 decimals) is essential.
- Race condition: two devices checking and editing concurrently can produce surprising resets; LWW is accepted per the plan, but document the behaviour.

**Definition of done:**
- Tests cover: lazy create on first GET; reset triggers when total changes; toggle persists; reset does not fire if total is unchanged but other lines change.
- Commit: `feat(shopping): check-state with lazy-create and quantity-bound reset`
- Gate check: check an item → edit servings → reload → item is unchecked.

---

### FEAT-39 — Shopping List view UI

**Goal:** A printable, mobile-friendly shopping list page: grouped by category, with check boxes, total quantities, contributing recipes (collapsed by default), and shelf-life warnings. PWA-cacheable shape established here (service worker arrives in FEAT-42).

**Estimate:** 3 hr. **Depends on:** FEAT-36, 37, 38. **Enables:** FEAT-42.

**Status:** Shipped 2026-06-19.

**Files:**
- `frontend/src/routes/_authed/plans/$planId.shopping.tsx`
- `frontend/src/components/shopping/category-section.tsx`
- `frontend/src/components/shopping/list-line.tsx`
- `frontend/src/components/shopping/shelf-life-badge.tsx`
- `frontend/src/print.css` (print stylesheet)

**Acceptance criteria:**
- List grouped by category in display order
- Each line: checkbox, ingredient name, total quantity + unit, contributing recipes (collapsible)
- Shelf-life warning rendered as a non-blocking badge with the `latestNeededDate`
- Check toggle calls `toggleChecked`; optimistic update
- Print stylesheet: hide nav, render in single column, keep category groupings, hide contributing-recipes section
- Works one-handed on a phone (large tap targets, no horizontal scroll)

**Implementation notes:**
- Optimistic updates on check toggle use the same hook scaffold as the slot updates (FEAT-31).
- The print stylesheet is small but valued — pre-shop print is a real flow.

**Manual verification:**
1. Open shopping list; check items; observe optimistic updates.
2. Print preview shows a clean shopping list.
3. Long category sections scroll smoothly on mobile.

**Common gotchas:**
- Avoid putting the check state in `localStorage`; the server is the source of truth (FEAT-42/42 handle offline separately).

**Definition of done:**
- Tests cover: category grouping render; line renders with shelf-life badge; check toggle optimistic update.
- Commit: `feat(shopping): list view with print-friendly stylesheet`
- Gate check: open the list, check items, print preview — all coherent.

---

### FEAT-40 — Responsive planner interactions: hide bank below `lg`, slot ↔ slot drag everywhere, bank → slot drag at `lg+`

> **Amended by DEC-84 (2026-09-29).** Click-to-assign no longer exists at `lg+`:
> bank → slot drag is the only bank assignment path, and a brief tap on a bank
> row does nothing. Acceptance criteria below that mention click-to-assign
> describe the original scope.

**Goal:** Reshape the planner around a single breakpoint, `lg` (1024 px). **Below `lg`**: the Recipe Bank is not rendered and the `recipes.list` infinite query is not started; recipe assignment routes through the existing slot-editor sheet (tap any slot → editor → flip `slot_type` to `recipe` → pick via the `SearchableCombobox`). **At `lg+`**: the bank renders alongside the grid and click-to-assign also works. **A `@dnd-kit/core` `DndContext` mounts at every viewport** with `PointerSensor` (5 px activation), `KeyboardSensor`, and `TouchSensor` (200 ms / 5 px activation) — populated slot cells are draggables and every slot cell is a droppable, so users can move / swap meals on phones, tablets, and desktops alike. The bank → slot drag path only triggers at `lg+`, since the bank itself is only mounted there. Drop on empty = move, drop on populated = swap (atomic, server-side). `[DEC-84: bank → slot DnD lg+ only; slot ↔ slot DnD at every viewport]` `[DEC-85: hide Recipe Bank below lg]`

**Estimate:** 4 hr. **Depends on:** FEAT-31. **Enables:** none.

**Status:** Shipped 2026-06-20.

**Reuse note:** Slot mutation goes through the existing `useOptimisticSlotUpdate` for bank → slot drops (same shape as click-to-assign). Slot ↔ slot relocate/swap uses a sibling hook `useOptimisticSlotRelocate` that mirrors the `onMutate` / `onError` / `onSettled` scaffold but patches two slots in cache. Don't fork the existing hook's internals — mirror them. The slot-editor sheet (FEAT-31) is reused unchanged below `lg` — including its recipe combobox path (`SearchableCombobox`). The slot card's named content regions (cross-cutting #14) gain an additive `dragHandle` / `droppable` prop pair; do not rewrite.

**Files:**
- `frontend/src/components/planner/dnd-provider.tsx` (new — DndContext + sensors + DragOverlay + screen-reader announcements; mounted at every viewport so slot ↔ slot drag works on phones too)
- `frontend/src/hooks/use-is-large-viewport.ts` (new — `matchMedia('(min-width: 64rem)')` via `useSyncExternalStore`; returns a boolean)
- `frontend/src/hooks/use-optimistic-slot-relocate.ts` (new — two-slot LWW patch)
- `frontend/src/routes/-components/planner-page.tsx` (extend — single boolean gates bank rendering, DnD mounting, and the layout)
- `frontend/src/components/planner/recipe-bank.tsx` (extend — bank rows become `useDraggable` when DnD is active)
- `frontend/src/components/planner/planner-grid.tsx` (extend — passes droppable wiring per cell when DnD is active)
- `frontend/src/components/planner/slot-cell.tsx` (extend — additive `dragHandle` / `droppableRef` props; existing click stays primary)
- `backend/src/trpc/routers/slots.ts` (extend with `relocate` procedure adjacent to `update`)
- `shared/src/schemas/slots.ts` (add `relocateSlotInputSchema = z.object({ sourceSlotId, destSlotId })`)

**Acceptance criteria:**
- `useIsLargeViewport()` returns true when `matchMedia('(min-width: 64rem)')` matches, updates on viewport change without a remount loop, and defaults to false during SSR / initial render
- `<DndContext>` mounts at every viewport with pointer, keyboard, and touch sensors; populated slot cells are draggable and every slot cell is droppable on phones, tablets, and desktops
- Below `lg`: `<RecipeBank>` is not rendered; `recipes.list` is not called; the assignment-hint banner is not rendered; tapping any slot opens the editor sheet, which assigns via its existing combobox path
- At `lg+`: bank renders alongside the grid; click-to-assign continues to work; bank → slot drag is enabled in addition to slot ↔ slot drag
- Bank → empty-slot drag fires the same mutation shape as click-to-assign (`slots.update`)
- Slot → empty-slot drag fires `slots.relocate({ sourceSlotId, destSlotId })`; source slot becomes empty, dest receives source's full content (`recipe_id`, `number_of_servings`, `chef_user_id`, `comment`, `cooks_base_recipe_id`, `cooks_base_servings`)
- Slot → populated-slot drag fires `slots.relocate`; contents swap fully
- Drag from bank onto a *populated* slot is rejected client-side (no mutation fires); user must clear first
- Cross-plan drops are impossible (single-plan only)
- Keyboard a11y: bank rows and populated slots respond to `space` / `enter` to grab; arrow keys navigate slots; `space` drops; `escape` cancels; dnd-kit screen-reader announcements fire on start / over / end / cancel
- Touch at `lg+` needs a 200 ms hold to lift a drag; a brief tap remains click-to-assign
- Optimistic updates roll back on error (both bank→slot and slot↔slot paths)
- Server `slots.relocate` is atomic under `withTransaction`; an error after the first write rolls back the second
- Server `slots.relocate` rejects cross-household source / dest with `FORBIDDEN`

**Implementation notes:**
- One `DndContext` for the whole planner page; `onDragEnd` discriminates draggable id namespace (`recipe:<id>` vs `slot:<id>`) and dispatches the appropriate mutation.
- `useOptimisticSlotRelocate` patches both slots in `setQueryData` on `onMutate`, captures the previous plan snapshot, and reconciles from the server response on `onSettled` (LWW per DEC-36). No invalidation — the server result is canonical.
- Cross-breakpoint transitions: do not reload; the tree re-mounts the bank as the hook flips. The `DndContext` itself stays mounted across breakpoints. Persist the `selectedRecipe` state only when bank is mounted.
- `slots.relocate` runs the two writes inside `withTransaction` (cross-cutting #4). Read source + dest under the transaction, derive the move-vs-swap branch server-side, write both rows.
- Schemas live in `/shared/src/schemas/` (cross-cutting #2).
- dnd-kit is ESM (DEC-01); verified at install.

**Manual verification:**
1. Below `lg` in DevTools: bank absent; tap a slot → editor opens → "Recipe" type → pick recipe → save. Assignment lands. Touch-and-hold (200 ms) on a populated slot and drag onto another slot: move / swap fires the relocate mutation.
2. At `lg+`: drag a recipe onto an empty slot; drag an assigned slot onto an empty slot (move); drag an assigned slot onto a populated slot (swap). Tab to a row, space to grab, arrow + space to drop. Touch (if on a touchscreen) — quick tap selects, 200 ms hold drags.
3. Resize across the `lg` cutoff in one session without reloading; both shapes behave correctly and `selectedRecipe` resets when the bank disappears.

**Common gotchas:**
- `useSyncExternalStore` is the safer hook for the viewport flag — `useState` + effect risks a brief mismatch on first paint.
- A `PointerSensor` without an activation distance eats every click; the 5 px constraint is load-bearing.
- A `TouchSensor` without a delay turns every scroll attempt into a drag. The 200 ms delay is load-bearing — do not lower it.
- Two-slot optimistic patches must capture the *previous plan snapshot* (not per-slot), so a rollback restores both slots atomically.
- Cross-breakpoint transitions must not orphan a `selectedRecipe`. Reset it when the viewport drops below `lg`.
- Hidden via CSS (`hidden`) vs not mounted: render-gate the bank so its query doesn't fire below `lg` (otherwise the perf win is moot).

**Definition of done:**
- Backend tests cover: move (empty dest), swap (populated dest), cross-household reject, transaction rollback on forced post-source error.
- Frontend tests cover: below `lg` omits bank and triggers editor on tap, but slot ↔ slot DnD wiring is still present (cursor-grab on populated slots); at `lg+` mounts the bank and full DnD, fires `update` on bank→slot drop, fires `relocate` on slot→slot drop with swap branch; touch sensor delay does not swallow taps.
- Commit: `feat(planner): responsive interactions with desktop drag-and-drop and phone editor-only flow`
- Gate check: below `lg` and at `lg+`, both assignment paths behave as specified; axe-core spot-check passes (FEAT-54).

---

### FEAT-41 — Plant points: day-level and plan-level (with serving-variation traversal and base-cook union)

**Goal:** Procedures `plants.forDay(planId, date)` and `plants.forPlan(planId)`. Both compute distinct plant-ingredient counts. Day/plan logic traverses `recipe.base_recipe_id` for serving-variation slots (so days running on leftovers don't appear plant-poor) and unions `slot.cooks_base_recipe_id` ingredients. Dedup handles the case where the meal's referenced base equals the cooked base. UI display on the planner. `[DEC-TBD: plant-points traversal rules for serving-variation and base-cook slots]`

**Estimate:** 3 hr. **Depends on:** FEAT-19 (recipe-level), 23, 27, 32. **Enables:** none specifically; quality feature.

**Status:** Shipped 2026-06-21.

**Reuse note:** The recipe-level `plant-points.ts` helper from FEAT-19 is the building block. The traversal logic is *new* but composed of the same `is_plant` distinction. Keep the traversal in one place; tests against the day/plan layer exercise the recipe-level helper indirectly.

**Files:**
- `backend/src/trpc/routers/plants.ts`
- `backend/src/lib/plant-points.ts` (extend with `forDay`, `forPlan`)
- `frontend/src/components/planner/plant-points-badge.tsx`
- `frontend/src/components/planner/planner-grid.tsx` (extend)

**Acceptance criteria:**
- `forDay`: collect plant ingredients from each slot's eating recipe (traversing `base_recipe_id` for serving-variation meals), union with the base-cook recipe's plant ingredients if `cooks_base_recipe_id` is set, then `COUNT(DISTINCT)`
- `forPlan`: same logic aggregated across all days
- Non-recipe slot types contribute zero unless they cook a base (a `cooks_base_recipe_id` set on a takeaway slot still counts)
- Dedup: if meal's `base_recipe_id` = `cooks_base_recipe_id` on the same slot, plant ingredients counted once
- UI: badge on each day row of the planner showing day total; plan total in the plan header

**Implementation notes:**
- Best done in one SQL query per granularity using UNION + DISTINCT — let the DB handle dedup.
- Refresh the badges in response to slot mutations (TanStack Query invalidation).

**Manual verification:**
1. Build a day with: one full recipe (3 plants), one serving-variation recipe whose base has 4 plants and accompaniments have 2 plants (some overlap). Expected total = distinct count.
2. Add a base-cook on a takeaway slot — day total updates.

**Common gotchas:**
- "Distinct" must be at ingredient id level; counting plant ingredient *names* will fail if the same ingredient is named differently in different recipes (it shouldn't, but the schema doesn't prevent it).
- The traversal must skip soft-deleted base recipes? No — base is referenced via FK with `ON DELETE RESTRICT`, so it can be soft-deleted but not hard-deleted; the rows still exist, traverse normally.

**Definition of done:**
- Tests cover: simple day (full recipes only); day with serving-variation meal traversing to base; day with base-cook union; dedup when meal base = cooked base; plan-level rollup.
- Commit: `feat(plants): day and plan plant-point procedures with serving-variation traversal`
- Gate check: hand-compute a tricky day's plant count; UI badge matches.

---

### FEAT-42 — PWA infrastructure: service worker + manifest + network-first for shopping list

**Goal:** Register a service worker via `vite-plugin-pwa`; ship a web manifest with icons and theme colours; the shopping-list GET uses a **network-first** strategy (always show server truth when reachable, fall back to cache on failure or timeout). `[DEC-TBD: PWA network-first for shopping list]`

**Estimate:** 3 hr. **Depends on:** FEAT-04, 39. **Enables:** FEAT-43.

**Status:** Shipped 2026-06-21.

**Files:**
- `frontend/vite.config.ts` (add `vite-plugin-pwa`)
- `frontend/public/manifest.webmanifest` (or generate via plugin config)
- `frontend/public/icons/*` (PWA icon set)
- `frontend/src/sw-register.ts`

**Acceptance criteria:**
- Manifest references the right icons and theme colours; `start_url` correctly set
- Service worker registered in production builds (skip in dev to avoid caching surprises)
- Network-first runtime caching configured for the shopping-list query URL pattern (tRPC URLs follow a `batch=1&input=...` shape — match by path prefix)
- On a clean install, browsing to a shopping list works; killing connectivity and reloading still shows the last-fetched list
- "Install app" affordance available in supporting browsers
- iOS Safari quirks accepted but documented (no install prompt, but add-to-home-screen still works)

**Implementation notes:**
- `vite-plugin-pwa` with `registerType: 'autoUpdate'` and Workbox runtime caching.
- Don't cache mutations or non-shopping-list reads — keep the cache surface tight.

**Manual verification:**
1. Production build; serve locally; load the shopping list.
2. Disconnect the network; reload — list still renders.
3. Reconnect; reload — server-fresh data shown.
4. Use the install affordance in a desktop Chrome to install the PWA.

**Common gotchas:**
- Service worker scope confusion: registered at `/`, scope must match the routes you intend to cache. Misconfiguring scope silently breaks caching.
- Skip dev-mode SW registration; Vite's HMR + a stale SW is a nightmare.

**Definition of done:**
- Tests cover: SW registration in prod; manifest fields present (probe via fetch in a test).
- Commit: `feat(pwa): service worker and manifest with network-first shopping list cache`
- Gate check: install the PWA, open a shopping list, go offline, reload — list renders from cache.

---

### FEAT-43 — Offline check-state queue + reconnect sync

**Goal:** When offline, `toggleChecked` mutations queue locally; on reconnect, the queue drains in order against the server. UI reflects the optimistic queued state. `[DEC-TBD: offline mutation queue, LWW conflict resolution accepted]`

**Estimate:** 3–4 hr. **Depends on:** FEAT-38, 42. **Enables:** none specifically; offline-shopping UX.

**Status:** Shipped 2026-06-21.

**Files:**
- `frontend/src/lib/offline-queue.ts` (IndexedDB-backed)
- `frontend/src/components/shopping/list-line.tsx` (extend with queued indicator)
- `frontend/src/lib/trpc.ts` (extend with a link that catches network errors and queues toggles)

**Acceptance criteria:**
- Toggle mutations made while offline are stored in IndexedDB with `{ id, planId, ingredientId, isChecked, queuedAt }`
- UI shows queued state immediately (optimistic) with a small "pending sync" indicator
- On `online` event (or service-worker `sync` event if used), queue drains in chronological order
- Successful drain removes the entry; failure (auth / network) keeps it for retry
- If two queued toggles target the same line, only the latest is kept (collapse on enqueue)
- Amended 2026-12-23: every tick goes through the queue, online or not, and leaves it once the server answers
  - Ticks are sent one at a time, oldest first, and only a line's newest tap is sent
  - They sync from any signed-in screen: on opening, on reconnecting, on coming back to the front, and on a timer while any are left
  - A tick the server refuses for good, such as one on an ingredient the plan no longer needs, is dropped with a message, and the rest carry on
  - A Storage Review lists marks still to be sent, and holds Confirm and Skip on them until they are
  - "Pending sync" shows at once while offline, or after 2 seconds online
- Conflict on sync (server's `lastCheckedQuantity` differs) — LWW per current line: the queued action wins, but if a quantity reset happened server-side the line may already be unchecked; surface the reconciliation gracefully

**Implementation notes:**
- IndexedDB is the right store (cookies/localStorage are too small/unsuitable).
- Use a small wrapper like `idb-keyval` or hand-roll a tiny store; full Dexie isn't needed for one queue.
- The "collapse on enqueue" rule keeps the queue O(lines) not O(taps).

**Manual verification:**
1. Open shopping list, go offline, check three items — each marked "pending sync".
2. Reconnect — pending markers clear; server state reflects the changes.
3. Offline, check then uncheck the same line; on sync, only the final state lands on the server.

**Common gotchas:**
- The `online` event lies on some networks (reports online when the link is captive-portal-blocked). Retry-on-failure is the fallback.
- IndexedDB writes are async and can be lost on browser crash; this is acceptable v1 risk per the plan's LWW posture.

**Definition of done:**
- Tests cover: queue persistence across reload; collapse-on-enqueue; drain order; failure-then-retry behaviour.
- Commit: `feat(shopping): offline check-state queue with reconnect sync`
- Gate check: offline → toggle several → reconnect → server state matches.

---

## Phase 6 — Observability & deploy hardening

### FEAT-44 — Pino → Axiom transport with req.id propagation

**Goal:** Ship Fastify's Pino logs to Axiom via a transport; the per-request `req.id` (established in FEAT-03) lands on every log entry in Axiom. `[DEC-TBD: Pino → Axiom for structured logs, 30-day free-tier retention]`

**Estimate:** 1–2 hr. **Depends on:** FEAT-03, 06. **Enables:** FEAT-45.

**Status:** Shipped 2026-06-21.

**Reuse note:** This is the second consumer of `req.id` after FEAT-03; FEAT-45 is the third. Keep the field name (`reqId` vs `request_id` vs `req.id`) consistent across all three or cross-reference breaks.

**Files:**
- `backend/src/plugins/logger.ts` (extend with Axiom transport)
- `flyctl secrets` for `AXIOM_TOKEN`, `AXIOM_DATASET`
- `docs/measurements.md` (note: log volume baseline)

**Acceptance criteria:**
- In production, Pino streams JSON entries to Axiom via the official transport (`@axiomhq/pino` or similar)
- Local dev keeps pretty-printed stdout (no Axiom send)
- Every entry includes `reqId` matching the value the same request shows in response headers (if exposed) and in Sentry tags (FEAT-45)
- Startup, shutdown, and error events all reach Axiom
- No PII is in log entries that wasn't already in the request line (specifically — request bodies are not logged)

**Implementation notes:**
- Pino transports run in a worker thread by default; verify the bundle handles that path (esbuild + `pino`'s transport spawn can be finicky — pre-bundle the transport or use Pino's `customLevels` to log to a custom stream).
- Decide log level: `info` in prod, `debug` for one-off debugging via env flag.

**Manual verification:**
1. Deploy with `AXIOM_TOKEN` set; hit production; check Axiom dashboard for entries with `reqId`.
2. Correlate one Axiom entry to the same `reqId` returned in the request's response header (if exposed) or in a Sentry error.

**Common gotchas:**
- Axiom's free tier has a per-event size limit; oversized payloads (large query results logged at debug) will drop silently. Stay at `info` in prod.
- Worker-thread transports + esbuild's bundle: the transport file must exist on disk at runtime. May need to copy it into the image or set Pino's `transport.target` to a bundled module.

**Definition of done:**
- Tests cover: not applicable (transport behaviour is verified via the deployed dashboard).
- Commit: `feat(observability): Pino transport to Axiom with req.id propagation`
- Gate check: produce a request in prod, find its `reqId` in Axiom.

---

### FEAT-45 — Sentry frontend + backend with PII scrubbing and req.id tag

**Goal:** Sentry React SDK + Sentry Node SDK initialised in both apps with `beforeSend` scrubbing (cookies, authorization headers, email addresses); session replay disabled; `req.id` attached as a tag on backend errors so they cross-reference Axiom entries; absolute-threshold alert configured in Sentry (>5 errors / 5 min). `[DEC-TBD: Sentry beforeSend PII scrubbing; replay disabled to skip cookie consent]` `[DEC-TBD: absolute-threshold alert; percentage-based unsuitable at low traffic]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-44. **Enables:** none specifically.

**Status:** Shipped 2026-06-21.

**Files:**
- `backend/src/plugins/sentry.ts`
- `frontend/src/lib/sentry.ts`
- `backend/src/server.ts` and `frontend/src/main.tsx` (init early)
- `flyctl secrets`: `SENTRY_DSN_BACKEND`, `SENTRY_DSN_FRONTEND`
- Sentry dashboard configuration (one-time)

**Acceptance criteria:**
- Backend Sentry initialised before Fastify plugins; captures unhandled errors and explicit `Sentry.captureException`
- Frontend Sentry initialised before React renders; captures error boundary errors and unhandled rejections
- `beforeSend` strips: `Cookie` header, `Authorization` header, any field named `email` (case-insensitive) anywhere in the payload
- Session replay disabled in both SDKs
- Backend attaches the current request's `reqId` as a Sentry tag on each captured event
- Sentry project alert: notify on >5 events / 5 min absolute threshold (configured in the Sentry dashboard, documented in `OPERATIONS.md`)
- Synthetic error in dev shows up in Sentry with scrubbed payload

**Implementation notes:**
- `beforeSend` is the right hook; `beforeBreadcrumb` for breadcrumbs that also leak (URL params).
- Add a `Sentry.setTag('reqId', reqId)` either via a Fastify hook or as the first action in the tRPC procedure middleware.

**Manual verification:**
1. Throw a synthetic error from a procedure; observe the Sentry event with the expected `reqId` tag and no `Cookie` header.
2. Throw from the frontend; observe in Sentry; payload doesn't contain the user's email.
3. Trigger 6 errors in 5 minutes; alert fires.

**Common gotchas:**
- Sentry's auto-instrumentation may capture request bodies in some configs; verify the scrub covers form data too.
- Don't ship the backend DSN to the frontend or vice versa — separate projects.

**Definition of done:**
- Tests cover: `beforeSend` scrub logic (pure function over a sample payload).
- Commit: `feat(observability): Sentry with PII scrubbing and req.id tag`
- Gate check: trigger a synthetic error end-to-end; Sentry event arrives, `Cookie` header absent, `reqId` tag present.

---

### FEAT-46 — Rate limiting via @fastify/rate-limit

**Goal:** `@fastify/rate-limit` configured: 100 req/min per IP for unauthenticated routes, 300 req/min per session for authenticated, and a tighter 5 requests per email per hour on the magic-link request endpoint. `[DEC-TBD: rate limits per NFR; tighter per-email limit on magic-link]`

**Estimate:** 1–2 hr. **Depends on:** FEAT-14. **Enables:** none specifically.

**Status:** Shipped 2026-06-22.

**Files:**
- `backend/src/plugins/rate-limit.ts`
- `backend/src/server.ts` (register plugin)

**Acceptance criteria:**
- Plugin registered before the tRPC adapter
- `keyGenerator` returns IP for unauth, session id for auth (where present), and email (from request body) for the magic-link route
- Storage: in-memory (single Fly machine — fine for v1; if scaled out later, plug Redis)
- 429 responses include a `Retry-After` header
- Returned error body uses a stable shape consistent with other tRPC errors (or escapes the tRPC envelope cleanly)

**Implementation notes:**
- The magic-link route lives under `/api/auth/*` which Better Auth owns; you may need to inspect the route handler and apply a per-route limit via Fastify hooks rather than the plugin's automatic key generation.
- Document the limits in `OPERATIONS.md` so legitimate burst use cases don't get misread as bugs.

**Manual verification:**
1. Hammer the magic-link endpoint with the same email 6 times in an hour — sixth request 429s.
2. Hit `/api/trpc/health.ping` 101 times in a minute as the same IP — 101st 429s.

**Common gotchas:**
- The IP behind Cloudflare is in `CF-Connecting-IP`, not `request.ip`. Configure Fastify to trust the proxy and use the right header.
- In-memory store + Fly auto-stop means counters reset on machine wake — accept this as v1 behaviour.

**Definition of done:**
- Tests cover: IP-based limit triggers; per-email limit triggers; legitimate request under limits passes; 429 carries `Retry-After`.
- Commit: `feat(security): rate limits per NFR with per-email magic-link limit`
- Gate check: hit each limit type from the running app; 429s observed.

---

### FEAT-47 — /api/health endpoint

**Goal:** A health endpoint that returns 200 + `{ ok: true }` when the server is up and the DB is reachable; 503 otherwise. Used by Fly's health checks (referenced from `fly.toml` since FEAT-05).

**Estimate:** 1 hr. **Depends on:** FEAT-09. **Enables:** robust deploys via FEAT-49.

**Status:** Shipped 2026-06-22.

**Files:**
- `backend/src/routes/health.ts`
- `backend/src/server.ts` (register; exempt from auth pre-handler)

**Acceptance criteria:**
- Endpoint at `GET /api/health`
- Performs a cheap DB probe (`select 1`) with a short timeout
- Returns 200 on success, 503 on DB failure
- Exempt from the auth pre-handler
- Exempt from rate limiting (Fly will hit it frequently)
- No logging at `info` level for this route (skip access log to keep volume sane) — or sample it

**Implementation notes:**
- A 2-second DB timeout is reasonable. Longer than that and Fly should consider the machine unhealthy.
- Don't read from a connection that's blocked on another query; the pool should give a fresh one quickly.

**Manual verification:**
1. `curl https://<domain>/api/health` returns 200 with the expected body.
2. With the DB stopped, `curl` returns 503.
3. Fly dashboard shows the machine as healthy.

**Common gotchas:**
- Logging this endpoint at `info` will balloon Axiom volume — drop or sample.
- Don't add caching to this endpoint; it must be fresh per call.

**Definition of done:**
- Tests cover: 200 happy path; 503 when DB is unreachable.
- Commit: `feat(backend): /api/health endpoint with DB probe`
- Gate check: confirm Fly's health-check passes on a deploy; force a DB outage in dev and observe 503.

---

### FEAT-48 — Explicit CSP policy

**Goal:** Replace `@fastify/helmet`'s default CSP with an explicit policy: `img-src 'self' res.cloudinary.com data:`, `connect-src 'self' <sentry-ingest>`, minimal `script-src` and `style-src` allowlist. Everything else defaults to `'self'`.

**Estimate:** 1–2 hr. **Depends on:** FEAT-03, 18, 45. **Enables:** none specifically.

**Status:** Shipped 2026-06-22.

**Files:**
- `backend/src/plugins/security.ts` (extend helmet config)

**Acceptance criteria:**
- `Content-Security-Policy` header set with the explicit policy
- `img-src` includes `'self'`, `res.cloudinary.com`, `data:`
- `connect-src` includes `'self'` and Sentry's ingest endpoint
- `script-src` and `style-src` allow `'self'` plus only what shadcn/Tailwind strictly requires (inline-styles for shadcn's CSS variables need handling — either nonce-based or `'unsafe-inline'` for styles only, documented as a known compromise)
- `frame-ancestors 'none'` (with `X-Frame-Options` as a backup)
- HSTS enabled

**Implementation notes:**
- Test the policy in a browser; the DevTools console will list violations.
- Inline styles from shadcn/ui (CSS-in-JS via Tailwind) are usually compiled out, but verify with a build.

**Manual verification:**
1. Load the prod app; DevTools console shows no CSP violations.
2. Manually craft a `<script>` tag injection on a page; CSP blocks execution.
3. Sentry events still send (connect-src includes its ingest).

**Common gotchas:**
- Cloudinary image transformations sometimes serve from `*.res.cloudinary.com` subdomains; verify the host matches your account.
- Adding `'unsafe-inline'` to `script-src` defeats the purpose; only do it for styles if absolutely necessary and document why.

**Definition of done:**
- Tests cover: header present in responses; key directives match the policy.
- Commit: `feat(security): explicit CSP policy with Cloudinary and Sentry allowlist`
- Gate check: load the prod app; no CSP console errors.

---

### FEAT-49 — GitHub Actions deploy workflow

**Goal:** On push to `main`, build the multi-stage image and run `flyctl deploy`; the `fly.toml` `release_command` (a bundled drizzle-orm migrator, `node /app/migrate.js`) executes migrations before traffic shifts; secrets pre-configured via `flyctl secrets set`. `[DEC-TBD: migrations run via release_command on deploy]` `[DEC-TBD: no staging environment, mitigated by Testcontainers and restore drills]`

**Estimate:** 2 hr. **Depends on:** FEAT-07, 06, 09. **Enables:** FEAT-50.

**Status:** Shipped 2026-06-22.

**Files:**
- `.github/workflows/deploy.yml`
- GitHub repo secret: `FLY_API_TOKEN`
- `docs/secrets-checklist.md` (or section in `OPERATIONS.md` later)

**Acceptance criteria:**
- Workflow triggers on push to `main` only
- Re-runs lint, typecheck, test as a gate (or depends on the CI workflow successful)
- `flyctl deploy` runs against the production app, with the `fly.toml` `release_command` (`node /app/migrate.js`) applying migrations before traffic shifts
- Migration failure aborts the deploy (no traffic shifts)
- Workflow surfaces deploy result (commit SHA, release id)
- All required `flyctl secrets` (Cloudinary, Resend, Sentry DSNs, Better Auth secret, Axiom token, R2 credentials, `FLY_API_TOKEN`, `FLY_API_TOKEN_BACKUP`) are checklisted and set ahead of first deploy
- Documented rollback: `flyctl releases rollback <release-id>`

**Implementation notes:**
- Build inside the workflow OR let `flyctl` build remotely — pick one (remote build is simpler if image is small).
- Keep the deploy job separate from CI to avoid double-work on PRs.

**Manual verification:**
1. Merge a no-op change to `main`; deploy workflow runs; production receives the new release.
2. Introduce a deliberately-broken migration on a branch; deploy aborts; production unchanged.

**Common gotchas:**
- `release_command` runs in a Fly Machine that gets torn down after; logs are short-lived. If a migration fails, capture logs via `flyctl logs --instance <release-id>` immediately.
- Secret rotation: changing a secret requires re-deploy or `flyctl machines restart`.

**Definition of done:**
- Tests cover: not applicable (workflow verified by observing a real deploy).
- Commit: `ci: deploy workflow with release-command migrations`
- Gate check: a push to `main` produces a successful production release including migration application.

---

### FEAT-50 — Nightly pg_dump → R2 backup workflow

**Goal:** A scheduled GitHub Actions workflow runs `pg_dump` via `flyctl proxy` against the Fly Postgres cluster and uploads the dump to a Cloudflare R2 bucket. `[DEC-TBD: off-site backup to R2, ~$0.50/month, vendor-catastrophe insurance]`

**Estimate:** 2–3 hr. **Depends on:** FEAT-49. **Enables:** FEAT-51.

**Status:** Shipped 2026-06-22.

**Files:**
- `.github/workflows/backup.yml` (cron)
- `scripts/backup.sh` (or inline in the workflow)
- GitHub secrets: `FLY_API_TOKEN_BACKUP` (deploy token scoped to the Postgres app), `BACKUP_DATABASE_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`

**Acceptance criteria:**
- Workflow runs daily on a cron schedule (off-peak, e.g. 03:00 UTC)
- `flyctl proxy` connects to Fly Postgres in the workflow runner
- `pg_dump --format=custom` produces a compressed dump
- Dump uploaded to R2 with a date-stamped key (e.g. `dumps/YYYY-MM-DD.dump`)
- Retention policy in R2: keep last N days (configure via R2 lifecycle rule)
- Workflow failure produces a GitHub issue or notification (Slack? GitHub built-in email?)

**Implementation notes:**
- `flyctl proxy` runs in the background; the workflow needs to wait for the local port to be ready, then run `pg_dump` against `localhost:<port>`.
- Use the `aws` CLI with R2's S3-compatible endpoint for upload, or use a Cloudflare-published action.

**Manual verification:**
1. Trigger the workflow manually; observe successful dump and R2 upload.
2. Download the dump from R2; restore it locally to a fresh Postgres and verify a known query returns expected data.

**Common gotchas:**
- The Postgres client version on the runner must be compatible with the server's version — use Postgres' official `postgresql-client-N` package matching the server's major.
- R2 doesn't support some S3 features; verify the upload command uses the right region/endpoint.

**Definition of done:**
- Tests cover: not applicable (verified by manual restore).
- Commit: `ci: nightly pg_dump to R2`
- Gate check: a manually-triggered run uploads a dump that restores cleanly to a local Postgres.

---

### FEAT-51 — OPERATIONS.md and rehearsed restore drills

**Goal:** A single `OPERATIONS.md` documenting: Fly snapshot list + restore-to-new-cluster procedure, R2-dump-to-fresh-cluster procedure, app rollback via `flyctl releases rollback`, secrets management, alert response runbook. Both restore paths rehearsed at least once.

**Estimate:** 3 hr (writing + actual restore drill). **Depends on:** FEAT-50. **Enables:** confidence to launch.

**Status:** Shipped 2026-06-22.

**Files:**
- `OPERATIONS.md`
- Log of the rehearsed restores (date, outcome, time taken) appended

**Acceptance criteria:**
- Document covers: every secret and where it's configured; every alert and what to do when it fires; the two restore paths with exact commands; rollback command; how to find a release id; how to view Axiom/Sentry for an incident
- Fly snapshot restore rehearsed: list snapshots, create a fork cluster, point a staging app at it (or accept that it just verifies the snapshot is intact), verify a known row is present
- R2 dump restore rehearsed: download a recent dump, restore to a fresh local Postgres, verify a known row
- Both rehearsals dated and logged in the document
- Rollback rehearsed: deploy a noop, then `flyctl releases rollback` to a prior; observe traffic on the prior release

**Implementation notes:**
- Restore drills feel low-value until they're not. Run them with a stopwatch; record the time-to-restore.
- The document is the artefact; the drill is the validation.

**Manual verification:**
1. Read the document fresh; could a stranger follow it to restore?
2. Both rehearsals have actually been performed.

**Common gotchas:**
- A restore drill that "works" but doesn't actually load the data is worse than no drill. Verify a known row at the end.
- Document the *current* tooling — if `flyctl` syntax changes, the doc decays. Date the entries.

**Definition of done:**
- Tests cover: not applicable.
- Commit: `docs(ops): OPERATIONS.md with rehearsed restore drills`
- Gate check: a sceptical reader (you, in a week) reading the doc could follow it cold.

---

### FEAT-52 — Cold-start time measurement and auto-stop decision

**Goal:** Measure cold-start time after the machine has been auto-stopped; if it exceeds a 3-second budget for the user's first request, reconsider auto-stop (always-on at ~$5/month is the alternative). (DEC-64: 3-second cold-start budget; auto-stop unless exceeded. Measured 2026-06-24 — see `docs/measurements.md`.)

**Estimate:** 1–2 hr. **Depends on:** FEAT-05, 06, 14. **Enables:** none specifically; informs ops cost decision.

**Status:** Shipped 2026-06-24.

**Files:**
- `docs/measurements.md` (extend)
- `fly.toml` (potentially: `min_machines_running` flipped if decision is always-on)

**Acceptance criteria:**
- Machine is allowed to auto-stop (verify via Fly dashboard)
- First request after sleep is timed, end-to-end from a remote `curl`, repeated several times for a stable measurement
- If average cold-start exceeds 3 s, document the decision: switch to always-on or accept the budget breach with justification
- Decision recorded in `docs/measurements.md` and (if applicable) `fly.toml` updated

**Implementation notes:**
- The first request after sleep includes machine wake + Node boot + first DB connection. esbuild's single-bundle helps; verify it's not e.g. 1.5 s of TypeScript transpile in dev configs leaking into prod.
- If consistently over budget, consider keeping `min_machines_running = 1` for a single small machine — the cost is small and the UX win is real.

**Manual verification:**
1. Force the machine to sleep (`flyctl machines stop` or wait); time the next request.
2. Repeat; tabulate.

**Common gotchas:**
- The Cloudflare proxy itself adds a few hundred ms during cold paths; measure both end-to-end and Fly-direct if accessible.
- The measurement is only valid for the current bundle size; redo it if the bundle changes meaningfully.

**Definition of done:**
- Tests cover: not applicable.
- Commit: `docs(ops): record cold-start measurement and auto-stop decision`
- Gate check: the decision and its supporting numbers are in `docs/measurements.md`.

---

### FEAT-53 — Playwright E2E for critical paths

**Goal:** Playwright covers the critical-path flows end-to-end against a real browser: sign in via magic link, create a recipe, plan a week including a batch-cook slot, generate the shopping list, check off items. Auth reuse via `storageState`. `[DEC-TBD: Playwright with storageState auth reuse]`

**Estimate:** 4 hr. **Depends on:** all functional features. **Enables:** confidence to deploy.

**Status:** Shipped 2026-06-22.

**Files:**
- `e2e/playwright.config.ts`
- `e2e/global-setup.ts` (sign in once, save storageState)
- `e2e/specs/*.spec.ts` (per critical path)
- CI workflow extension to run e2e against a deployed preview (or a dedicated e2e environment)

**Acceptance criteria:**
- `global-setup` performs one magic-link sign-in (with a special test path that returns the token directly when called with a known test header, OR by reading the most recent verification row from a test DB) and saves `storageState`
- Test 1: sign-in via the storage state loads the authed home page
- Test 2: create a recipe through the editor and see it on the browse page
- Test 3: create a plan, assign a serving-variation meal to one slot and the corresponding base cook on an earlier slot
- Test 4: generate the shopping list and verify the line totals and the serving-variation-no-double-count rule
- Test 5: check off items; reload; check state persists
- All five tests pass in CI within ~5 minutes total

**Implementation notes:**
- The magic-link test-helper path: a backend procedure exposed only when `NODE_ENV=test` that returns the latest verification token for an email; or seed the verification row directly. Document the chosen approach.
- Tests run against a clean DB (seed reference data, then start each test with a known fixture).

**Manual verification:**
1. `pnpm e2e` locally — all green.
2. CI runs — all green.

**Common gotchas:**
- Flaky tests around optimistic updates: use Playwright's `expect.poll` or `waitFor` rather than fixed timeouts.
- Magic-link verification token capture without compromising prod: only expose the test helper conditionally; double-check it can't be reached in prod.

**Definition of done:**
- Tests cover: see above acceptance criteria.
- Commit: `test(e2e): Playwright critical-path coverage with storageState auth`
- Gate check: e2e workflow green in CI.

---

### FEAT-54 — WCAG 2.1 AA spot-check via axe-core

**Goal:** Run axe-core inside Playwright against the main views (sign-in, recipe browse, recipe editor, planner, shopping list) in both light and dark themes; fail on violations.

**Estimate:** 2 hr. **Depends on:** FEAT-53, 16. **Enables:** none specifically.

**Status:** Shipped 2026-06-23.

**Files:**
- `e2e/specs/a11y.spec.ts`
- `e2e/playwright.config.ts` (extend)

**Acceptance criteria:**
- axe-core integrated via `@axe-core/playwright`
- Spec exercises: sign-in page, browse, editor, planner, shopping list
- Each view tested in both light and dark themes
- Test fails on any WCAG 2.1 AA violation (configurable severity threshold)
- Known accepted exceptions documented in `OPERATIONS.md` with reasoning (any colour-contrast tweaks are addressed, not waived, where possible)

**Implementation notes:**
- shadcn/ui defaults are generally AA-compliant; custom colours and tight contrast on hover/focus states are the usual offenders.
- Dark theme is where this most often surfaces problems — don't skip it.

**Manual verification:**
1. Run the a11y spec; review violations; fix or document accepted exceptions.
2. Repeat after each significant UI change.

**Common gotchas:**
- axe-core reports false positives occasionally; the documented-exception path lets you ignore individual rules per element, but be sparing.
- Toggling the theme in a test requires the same `ThemeProvider` plumbing as the user uses — test it via the settings page or by pre-setting a session.

**Definition of done:**
- Tests cover: axe-core run produces zero violations (or only documented ones) on each main view in both themes.
- Commit: `test(a11y): axe-core spot-check across main views and themes`
- Gate check: a11y spec green in CI; documented exceptions list reviewed and minimal.

---

## Post-v1 additions

### FEAT-55 — Recipe portions stepper and ingredients under each method step

**Goal:** On the recipe page, show ingredient amounts for a chosen number of portions, and list under each method step the ingredients that step uses, with optional per-step amounts that scale too. Planner dish links open a recipe at the portions being cooked. (DEC-98, DEC-99)

**Estimate:** 1–2 days. **Depends on:** FEAT-21 (recipe editor), FEAT-31 (planner dish links). **Enables:** none specifically.

**Status:** Shipped 2026-10-03.

**Files:**
- `shared/src/schemas/recipe-search.ts` (new), `shared/src/schemas/recipes.ts`, `shared/src/schemas/errors.ts`
- `backend/src/db/schema/recipes.ts`, `backend/drizzle/0020_ordinary_liz_osborn.sql` (table + one-off fill)
- `backend/src/trpc/procedures/recipes.ts` (`get`, `replaceMethod`, `replaceIngredients`), `backend/src/trpc/procedures/ingredients.ts` (`delete`)
- `frontend/src/lib/scale-quantity.ts`, `step-ingredient-amounts.ts`, `step-ingredient-suggestions.ts` (new); `step-highlights.ts`
- `frontend/src/components/portions-stepper.tsx`, `step-ingredient-chips.tsx` (new); `recipe-name-link.tsx`, `recipe-editor/method-editor.tsx`
- `frontend/src/routes/_authed/recipes/$recipeId.index.tsx`, `routes/-components/recipe-detail-page.tsx`, `recipe-edit-page.tsx`

**Acceptance criteria:**
- The recipe page has a servings stepper beside the Ingredients heading (1–50, "Reset to N"); the number lives in `?servings=` and a malformed or out-of-range value falls back to the recipe's own servings
- Stepper changes replace the history entry and keep the scroll position
- At the recipe's own servings, amounts render exactly as before; scaled amounts follow the DEC-98 rounding rules and are never unit-converted
- A planner or home-page dish with `prepared > 0` links to its recipe at `?servings=<prepared>`; a leftovers dish links unscaled
- While scaled, quantities in step text aren't bolded, and if any step states an amount a note says those amounts are for the original servings
- Each method step lists the ingredients it uses as chips below its text, in ingredient-list order, scaled with the stepper
- A chip shows a stated amount as entered; a blank amount shows what's left of the total when it's the only blank step for that ingredient, otherwise just the name
- The editor suggests a step's ingredients and amounts from its text; an unedited step follows its text, an edited one gets dashed suggestions only
- Saving Method is blocked, in the editor and on the server, when an ingredient's stated step amounts exceed its recipe total; saving Ingredients is never blocked by step amounts
- Removing an ingredient from the recipe removes its step links; deleting a household ingredient isn't blocked by a leftover step link
- Existing recipes get links filled once by the migration (names only, amounts blank)

**Implementation notes:**
- Links are keyed by household ingredient, not `recipe_ingredients` row, because both section saves are full replaces (DEC-99).
- The one-off fill is SQL and the editor's suggestions are TypeScript; they follow the same rules but are separate code, which is acceptable for a one-off.

**Manual verification:**
1. Restore last night's prod backup locally (FEAT-51 drill), run the migration, and check the filled links on a handful of real recipes.
2. Open a planner dish cooked for more than the recipe's servings; check the amounts and chips, then step down and reset.
3. In the editor, write a new step mentioning two ingredients with an amount; check the chips, save, and view the recipe.

**Common gotchas:**
- Step text amounts are never rewritten; only the chips and ingredient list scale.
- A stale client bundle fails `replaceMethod` validation until it reloads (the new `ingredients` field is required).

**Definition of done:**
- Tests cover: rounding table and the identity rule; the chip amount rule; suggestions (names, last-word fallback, longest-first, amounts, ranges); backend link writes, over-total rejection, cleanup on ingredient save and delete, rollback; the migration's fill block against seeded rows; detail page stepper/chips/note; method editor chips and blocking; dish link params; e2e planner → scaled recipe and editor suggestions.
- Commit: `feat(recipes): scale amounts by portions and list ingredients under each method step`
- Gate check: from a planner slot cooking 4 portions of a 2-serving recipe, the recipe page shows doubled amounts in the list and in the step chips.

---

### FEAT-56 — Recipes page filters: source, times and ingredients, with the tag filter in the same format

**Goal:** Filter the recipes page by source, total time, active time and ingredient, alongside tags, from one row of filter buttons. The search and filters live in the URL, so Back from a recipe restores them. (DEC-100)

**Estimate:** 1 day. **Depends on:** FEAT-19 (browse view), DEC-97 (tags). **Enables:** none specifically.

**Status:** Shipped 2026-10-03.

**Files:**
- `shared/src/schemas/recipes.ts`, `shared/src/schemas/recipe-search.ts`
- `backend/src/trpc/procedures/recipes.ts` (`list`; `listSources` and `listIngredients` are new)
- `frontend/src/components/ui/popover.tsx`, `frontend/src/components/recipe-filters/*`, `frontend/src/lib/recipe-filters.ts` (all new)
- `frontend/src/routes/_authed/recipes/index.tsx`, `routes/-components/recipes-page.tsx`
- `e2e/fixtures/db.ts`, `e2e/specs/recipe-filters.spec.ts` (new), `recipe-tags.spec.ts`, `a11y.spec.ts`

**Acceptance criteria:**
- The recipes page shows filter buttons for Tags, Source, Total time, Active time and Ingredients; Tags, Source and Ingredients are hidden when there's nothing to pick
- Source lists only sources on a listed recipe; picking several shows recipes from any of them
- Total time and Active time are separate filters, each offering Any or up to 15, 30, 45, 60, 90 or 120 min (the limit itself included); a recipe with no time recorded is hidden while that filter is set
- Ingredients offers only ingredients on a listed recipe and searches them as you type; a recipe must use every picked ingredient (up to 10); optional lines count; a serving variation also matches on its base recipe's ingredients
- The tag filter is a checklist in the same popover format, and picking several tags still requires all of them
- A set filter's button fills in and names its value; each panel has Clear; "Clear filters" resets every filter but keeps the name search
- Filters combine with each other and with the name search, and infinite scroll works under any combination
- The search and filters live in the URL; changes replace the history entry; opening a recipe and pressing Back restores them; a malformed value is dropped rather than failing the page
- The Recipe Bank and slot-editor picker are unchanged

**Implementation notes:**
- Ingredient matching is one `EXISTS` per ingredient, with `recipe_id IN (recipes.id, recipes.base_recipe_id)`, so a variation matches its base's lines.
- The two option reads use the default `pickableRecipesWhere()`, matching the recipes page's own list call. `listTags` uses `includePickerHidden` because it also serves the bank and picker.

**Manual verification:**
1. On the recipes page, pick an ingredient and a total time, open a recipe, then press Back. The same filters and results show.
2. Pick an ingredient used only by a base recipe; its serving variations are listed too.
3. At phone width, check the filter row wraps and each panel fits on screen.

**Common gotchas:**
- The search box writes to the URL after a debounce. The page tells its own write apart from a link changing the search, so the box isn't trimmed while you type.
- A time radio is controlled by the URL, which updates a moment after the click. In Playwright, click and then wait for `toBeChecked()` rather than using `check()`.

**Definition of done:**
- Tests cover:
  - Backend: each filter (inclusive limits, untimed recipes, a foreign source, ingredient AND, optional and duplicate lines, a variation matching via its base), all filters with search, tags and the cursor, both option reads, and the input limits.
  - Filter bar: each panel, button summaries, Clear, "Clear filters" and the ingredient limit.
  - Recipes page: reading the URL, writing it (replacing the entry), resetting when a link changes it, and not trimming the box on its own write.
  - e2e: ingredient and time filters with Back, the source filter, and an axe scan with a panel open.
- Commit: `feat(recipes): filter the recipes page by source, times and ingredients`
- Gate check: from a filtered recipes page, open a recipe and press Back; the same filters and results show.

---

### FEAT-57 — Health score groundwork: storage, reads and stale tracking, hidden in the UI

**Goal:** Store a 1–10 AI health score per recipe and mark it stale when the recipe changes, ready for a later feature that produces the scores. Nothing about the score shows in the UI yet. (DEC-101)

**Estimate:** 0.5 day. **Depends on:** FEAT-11 (recipes schema), FEAT-20 (recipe writes), FEAT-23 (serving variations). **Enables:** FEAT-66 (scoring).

**Status:** Shipped 2026-10-03.

**Files:**
- `backend/src/db/schema/recipe-health.ts` (new), `backend/src/db/schema/index.ts`, `backend/drizzle/0022_recipe_health_scores.sql` (new)
- `backend/src/lib/health-score-staleness.ts` (new)
- `backend/src/trpc/procedures/recipes.ts` (`list`, `get`, `updateHeader`, `replaceIngredients`, `replaceMethod`, `setServingVariationFields`)
- `shared/src/schemas/recipes.ts`, `shared/src/index.ts`
- Frontend test fixtures only (`healthScore: null`)

**Acceptance criteria:**
- `recipe_health_scores` holds at most one score per recipe, from 1 to 10, with a summary, the model, the time scored and a stale flag that defaults to false
- `recipes.list` returns `healthScore` as `{ score, isStale }` or `null`; `recipes.get` also returns `summary` and `scoredAt`
- A score is marked stale when the ingredient lines change, the step text changes, `baseServings` or a nutrition value changes, or a variation's base changes
- Editing a base recipe also marks its serving variations' scores stale
- Re-saving unchanged ingredients or method leaves the score as it was, and so does changing only the name, description, image, tags, times, cost, source, tips, safety notes, prep-ahead marks or step amounts
- Nothing about the score appears in the UI

**Implementation notes:**
- The writes compare before they replace, because Save & Finish re-sends every section.
- Ingredient quantities compare as numbers, since the DB pads them to 3 dp.

**Manual verification:**
1. Insert a score row for a recipe with SQL, then open the recipe. Nothing about the score shows.
2. Save & Finish that recipe without changes: `is_stale` stays false. Change one ingredient amount and save: it turns true.

**Common gotchas:**
- A new write path that changes ingredients, method text, servings, nutrition or the base link must call `markHealthScoreStale` inside its transaction (cross-cutting #21).

**Definition of done:**
- Tests cover:
  - Schema: the table, the 1–10 check, one row per recipe, and the stale flag defaulting to false.
  - Procedures: `null` and populated scores from list and get; each write path marking stale on a real change and not on an unchanged re-save or an unrelated field; a base edit marking its variations; a variation's base changing.
- Commit: `feat(recipes): store health scores and mark them stale when a recipe changes`
- Gate check: the manual verification above against a local database.

---

### FEAT-58 — Nutrition per serving on the recipe page and in the editor

**Goal:** Show a recipe's per-serving nutrition on its page and let the editor set it, with gram values to 2 decimal places. (DEC-102)

**Estimate:** 0.5 day. **Depends on:** FEAT-19 (recipe page), FEAT-21 (editor). **Enables:** FEAT-66, whose scorer reads these values (DEC-112).

**Status:** Shipped 2026-10-03.

**Files:**
- `backend/src/db/schema/recipes.ts`, `backend/drizzle/0021_macro_grams_decimal.sql` (gram columns to `numeric(6,2)`)
- `shared/src/schemas/recipes.ts` (calories and gram validation)
- `frontend/src/lib/nutrition.ts`, `frontend/src/components/recipe-nutrition.tsx` (both new)
- `frontend/src/routes/-components/recipe-detail-page.tsx`
- `frontend/src/components/recipe-editor/header-fields.tsx`

**Acceptance criteria:**
- The recipe page shows "Nutrition per serving" after the ingredients, listing only the recorded values, in the order calories, fat, saturates, carbs, sugars, fibre, protein, salt, each with kcal or g
- A zero shows; the section is hidden when nothing is recorded; the portions stepper doesn't change the values
- The editor's Details section has eight optional nutrition fields; saving sends only the changed values; a blank field saves as no value
- Calories take whole numbers; gram values take up to 2 decimal places, and a third decimal place shows "Use at most 2 decimal places" and blocks the save
- Gram values round-trip exactly (0.45 g saves and shows as 0.45 g)

**Manual verification:**
1. Edit a recipe, enter 410 kcal and 0.45 g salt, save, and open the recipe. Both show under "Nutrition per serving".
2. Change the portions. The nutrition values stay the same.
3. At phone width, the nutrition grid shows two columns and the editor fields fit.

**Common gotchas:**
- Values are per serving and never scaled.
- Migration `0021` fails if a stored gram value is 10,000 or more.

**Definition of done:**
- Tests cover:
  - Nutrition list: order, units, number formatting, a zero, and hidden when empty.
  - Editor: decimal values submitted as numbers; a third decimal place rejected.
  - Recipe page: the section shown and hidden.
  - Edit page: a changed value sent as a one-field patch.
  - Backend: the decimal round trip, the column types, and the calorie and gram limits.
- Commit: `feat(recipes): show and edit nutrition per serving`
- Gate check: manual verification step 1 against a local database.

---

### FEAT-59 — Import groundwork: separate import drafts, and an "estimated" flag on nutrition

**Goal:** Two small schema changes Recipe Import needs, each useful on its own. Import drafts get their own kind, so they can't collide with manual new-recipe drafts, and recipes get a flag that labels estimated nutrition. (DEC-106, DEC-108)

**Estimate:** 0.5 day. **Depends on:** FEAT-21 (drafts), FEAT-58 (nutrition). **Enables:** FEAT-60, FEAT-61.

**Status:** Shipped 2026-10-04.

**Files:**
- `backend/src/db/schema/recipe-drafts.ts` (`kind`), `backend/src/db/schema/recipes.ts` (`nutritionIsEstimated`), one migration (new)
- `backend/src/trpc/procedures/recipe-drafts.ts` (manual-only `getNewDrafts` and `delete({ recipeId: null })`), `backend/src/trpc/procedures/recipes.ts` (`nutritionIsEstimated` on `get`, `create` and `updateHeader`)
- `shared/src/schemas/recipe-drafts.ts`, `shared/src/schemas/recipes.ts`
- `frontend/src/components/recipe-nutrition.tsx` and `frontend/src/routes/-components/recipe-detail-page.tsx` (label), `frontend/src/components/recipe-editor/header-fields.tsx` (checkbox), `frontend/src/routes/-components/recipe-new-page.tsx` and `recipe-edit-page.tsx` (defaults and patch)
- `docs/plan.md` (the two new columns)

**Acceptance criteria:**
- `recipe_drafts.kind` is `manual` or `import`, defaulting to `manual`, and existing drafts become `manual`. An import draft can't have a `recipe_id`
- `getNewDrafts` returns only manual drafts, and `delete({ recipeId: null })` deletes only manual drafts
- `recipes.nutrition_is_estimated` defaults to false; `recipes.get` returns it, and `create` and `updateHeader` write it
- While it's set, the recipe page heads the nutrition section "Nutrition per serving · estimated"
- The editor shows the flag as an "Estimated" checkbox in the nutrition group, when creating and when editing a recipe. Ticking it then saving sets it, and unticking it then saving clears it
- Changing only the flag doesn't mark a health score stale
- Manual recipe creation and editing behave as before

**Implementation notes:**
- Nothing writes `kind = 'import'` yet; FEAT-60 does. An upsert by `draftId` keeps the row's kind.
- Amended at kick-off (2026-10-04): the checkbox also shows when creating a recipe, so manually entered nutrition can be marked estimated (DEC-106 amended), and a CHECK keeps import drafts free of a `recipe_id` (DEC-108 amended).

**Manual verification:**
1. Set `nutrition_is_estimated` on a recipe with SQL. The recipe page shows "· estimated". Untick it in the editor and save, and the label goes.
2. Start a new recipe so a manual draft exists, then insert an import-kind draft row with SQL. Reload `/recipes/new`: the manual draft loads. Create the manual recipe: the import row is still there.

**Common gotchas:**
- The flag isn't a nutrition value, so `markHealthScoreStale` ignores it (DEC-106).

**Definition of done:**
- Tests cover:
  - Migration: both defaults.
  - Drafts: `getNewDrafts` and `delete({ recipeId: null })` ignoring import drafts.
  - The flag read and written, and changing it alone not marking a score stale.
  - Frontend: the label shown and hidden; the checkbox sent as a one-field patch.
- Commit: `feat(recipes): keep import drafts apart and label estimated nutrition`
- Gate check: manual verification steps 1–2 against a local database.

---

### FEAT-60 — Recipe Import backend: the reader seam and import procedures, from pasted text

**Goal:** The server side of Recipe Import for pasted text. A swappable reader turns the text into a proposal, every proposal is normalised to the data's rules, and procedures start an import, list, read and discard import drafts, and create the reviewed recipe in one transaction. There's no UI yet; FEAT-61 builds Import Review on this. (DEC-103, DEC-104, DEC-105, DEC-106, DEC-108, DEC-109, DEC-110)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-59. **Enables:** FEAT-61, FEAT-62, FEAT-63, and FEAT-66 (shared helpers).

**Status:** Shipped 2026-10-04.

**Files:**
- `backend/package.json` (`@anthropic-ai/sdk`), `backend/src/config.ts` (`ANTHROPIC_API_KEY`, `RECIPE_IMPORT_ADAPTER`, `RECIPE_IMPORT_MODEL`), `docs/secrets-checklist.md`
- `backend/src/lib/recipe-reader/` (new): the `RecipeReader` interface, the `anthropic` adapter (prompt, structured outputs), the `fake` adapter, and choosing an adapter from config
- `backend/src/lib/recipe-import/` (new): `normaliseProposal`
- Shared model-feature helpers (new, named generically for scoring to reuse, cross-cutting #22), in `backend/src/lib/model-features/`: the Anthropic client setup, the feature-tagged usage logger, plain-text stripping and the structured-output schema helper. The eval runner moved to FEAT-82 at kick-off, and the import eval set is now FEAT-87
- `backend/src/trpc/procedures/recipe-imports.ts` (new: start, list, get, discard, create recipe), `backend/src/trpc/router.ts`
- `backend/src/lib/recipe-writes.ts` (new: write code shared by `recipes.ts` and create recipe), `backend/src/trpc/procedures/recipes.ts` (uses it)
- `backend/src/plugins/rate-limit.ts` (import limit), `backend/src/trpc/context.ts` and `backend/src/server.ts` (the reader and the limit on the context)
- `fly.toml` and `backend/.env.example` (reader settings)
- `shared/src/schemas/recipe-imports.ts` (new: the shapes below), `shared/src/schemas/errors.ts`, `shared/src/index.ts`

**Shapes** (code in `shared/src/schemas/recipe-imports.ts`; names provisional). Three shapes, one owner each (DEC-108). The drafts envelope still leaves `fields` to the editor.
- **Proposal:** what `normaliseProposal` returns. `start` writes it into the import draft once, as `fields.proposal`.
  - `header`: name, description, `baseServings`, times, nutrition, `sourceUrl`, `sourceDetail`; cost and image always null. `source`: `{ id } | { newName } | null`.
  - `newIngredients`: `{ key, name, categoryId, defaultUnitId, isPlant, averageShelfLifeDays }[]`. The key is local to the draft.
  - `ingredients`: rows of `{ key, ingredient: { id } | { newKey }, quantity, prepTypeId, isOptional, originalLine }`. `quantity` is a decimal string in that ingredient's unit, as `recipeQuantitySchema`.
  - `method`: steps of `{ key, instruction, safetyNote, tip, prepAhead, ingredients: { ingredient: { id } | { newKey }, quantity | null }[] }`.
  - `tags`: existing tag names only.
  - `estimates`: marks by path: `header.<field>`, `ingredient:<key>.quantity` with kind `converted` or `nominal`, and `step:<key>.<field>`.
  - `notes`: up to five plain-text notes from the reader, e.g. "the method seems to continue on another page". Shown in Import Review and never saved.
  - `reader`: `{ adapter, model }`, and the import input (the pasted text here; image ids and the link come in FEAT-62 and FEAT-63).
- **Editor sections:** owned by the editor, as today. FEAT-61 maps the proposal into them on first open. This feature doesn't write them.
- **Create-from-import input:** what the client sends to create recipe. The reviewed header and source, new ingredients, rows and steps with `{ id } | { newKey }` references, tag names, and whether any nutrition Estimate is left, which sets `nutritionIsEstimated`. Validated by Zod like any write. The server never reads the draft to create the recipe.
- `start` returns `{ kind: 'draft', draftId }` or `{ kind: 'several', names }`. "Several" creates no draft, and the client calls `start` again with `pick` and the same input.

**Acceptance criteria:**
- `start` with pasted text returns a draft id. The import draft (`kind = 'import'`) holds the proposal and the adapter and model that produced it
- Each row carries its original line, with the quantity in the matched or proposed ingredient's unit
- Estimates are marked: converted and nominal quantities, and any header, time, nutrition, tip, safety-note, step-link or prep-ahead value the text didn't state
- An unmatched line becomes a row pointing at a proposed new ingredient by key. A recognised publication matches a Source or is proposed by name
- Text holding several recipes returns their names and creates no draft, and `start` with `pick` imports the chosen one
- Text that isn't a recipe, or a model refusal, gives `IMPORT_NOT_A_RECIPE`. A timeout or provider failure gives a try-again domain error. Neither creates a draft
- An import gives up after 75 seconds
- Imports beyond the per-user limit are refused
- A candidate that fails the proposal schema gives the try-again error and creates no draft
- An ingredient, tag or source id that wasn't sent to the reader never reaches the draft: an unknown ingredient becomes a proposed new ingredient, and an unknown tag is dropped
- Cost per serving and image are always blank, tags are only existing household tags, and model text contains no markdown
- Create recipe resolves the new-ingredient and new-source keys, writes the new sources, new ingredients, recipe, lines, method, step links and tags in one transaction, then deletes the draft. A failure partway leaves nothing behind
- A proposed new ingredient whose name was taken after the import gives `INGREDIENT_NAME_TAKEN`, identifying the row, and nothing is created
- `list` returns the user's import drafts, newest first. `get` and `discard` act on one by id. Only the user who started an import can see or discard it, and none of them touch manual drafts
- Changing `RECIPE_IMPORT_ADAPTER` or `RECIPE_IMPORT_MODEL` changes the reader with no code change, and config refuses `fake` in production
- Each import logs `reqId`, input kind, adapter, model, tokens, latency and outcome, and no prompt or model text

**Implementation notes:**
- Adapters return an unvalidated candidate. `normaliseProposal` validates it against the proposal schema, strips markdown, checks references and blanks cost and image, the same for every adapter (DEC-109). Adapters never log.
- Read the `claude-api` skill before writing the `anthropic` adapter. Use structured outputs, not forced tool choice, which Opus 5.5 rejects. Set effort explicitly. Map a refusal to not a recipe.
- The prompt must give each proposed new ingredient a key before the steps refer to it.
- Adapters honour the `AbortSignal`. Set the SDK's timeout and retries so that retries can't push a request past 75 seconds.
- The `fake` adapter returns canned outcomes chosen by the input text, so tests and e2e can drive the proposal, several-recipes and not-a-recipe paths.
- This feature sets the pattern in cross-cutting #22. Build only what import needs, but give the usage logger a `feature` field and let the eval runner take a feature name and an adapter, so scoring reuses them without renaming.
- Create recipe should reuse the write code of `create`, `replaceIngredients`, `replaceMethod` and `replaceTags`, extracted into functions that take a `tx`, not copy it. Confirm the shape at kick-off.
- The household lists sent to the reader are scoped by `CURRENT_HOUSEHOLD_ID` (DEC-17).
- A new recipe has no health score, so create recipe doesn't call `markHealthScoreStale`.
- Amended at kick-off (2026-10-04):
  - `RECIPE_IMPORT_EFFORT` (default `medium`) sets effort, so it moves with the model without a code change. Config defaults the adapter to `fake` outside production and requires a real one in production.
  - The `anthropic` adapter turns on Anthropic's server-side refusal fallback; the draft and logs record the model that answered (DEC-104 amended).
  - The import limit is 14 `start` calls per user per hour, every call counted, checked inside `start` so the refusal is `TOO_MANY_REQUESTS` with `IMPORT_RATE_LIMITED`.
  - Adapters return a candidate shaped by `recipeImportCandidateSchema` (structured-output friendly); its rows refer to household ingredients as `{ id, name }`. A proposed new ingredient keeps a category or unit that wasn't sent as null (DEC-109 amended).
  - Create from import: an existing ingredient's row carries `unitId` for the unit-mismatch check; cost and image are accepted from the cook; a source proposed by name that exists by then is linked; step amounts are checked against the submitted lines; `INGREDIENT_NAME_TAKEN` carries the `newKey`. The draft is deleted first inside the transaction, so a second "Create recipe" finds nothing and rolls back (DEC-108 amended).
  - The eval runner and eval set move to FEAT-82, with manual verification steps 1 and 2. The eval set and both steps are now FEAT-87 (2026-12-23).
- Amended after the FEAT-62 deploy (2026-10-04): Anthropic refused the structured-output schema, so every import failed in production. The `anthropic` adapter now describes the reply in its prompt instead of using structured outputs, and a request the provider refuses outright is `IMPORT_REQUEST_REJECTED` rather than "try again" (DEC-104 and DEC-109 amended).

**Manual verification:**
1. Run the eval runner on a pasted recipe through the `anthropic` adapter. It finishes within the time limit, and the proposal shows "2 tbsp olive oil" as millilitres with its original line.
2. Run it on a shopping list. It reports not a recipe.
3. Against a signed-in local app with a real key, call `start` and check the `recipe_drafts` row: `kind = 'import'`, the proposal, and the adapter and model.

Steps 1 and 2 moved out with the eval runner (kick-off, 2026-10-04), and are now in FEAT-87.

**Common gotchas:**
- `baseServings` is required. If the text doesn't state it, it's an Estimate.
- Prompts and model output never go to Pino or Sentry (DEC-104).
- Tests use the `fake` adapter. Only the eval set calls a real provider.

**Definition of done:**
- Tests cover:
  - `normaliseProposal`: schema failures, markdown stripping, unknown ids (ingredient → proposed new, tag dropped, source → no match), cost and image blanked, Estimate marks kept.
  - Choosing an adapter: config picks the adapter and model, and `fake` is refused in production.
  - The `anthropic` adapter, with the SDK's HTTP layer faked: the request shape, a refusal mapped to not a recipe, an abort mapped to a timeout.
  - `start`: a `fake` outcome becoming an import draft that records the reader; several recipes; not a recipe; timeout and provider error; the rate limit; household scoping of the lists sent.
  - Create recipe: one transaction; keys resolved for rows, step links and the source; rollback on a failure partway; `INGREDIENT_NAME_TAKEN`; the draft deleted.
  - `list`, `get` and `discard`: ownership, newest first, and manual drafts untouched.
- Eval set: moved out at kick-off (2026-10-04), and now FEAT-87.
- Commit: `feat(recipes): read a pasted recipe into an import draft and create it in one transaction`
- Gate check: manual verification step 3 (steps 1 and 2 moved to FEAT-87).

---

### FEAT-61 — Import page and Import Review

**Goal:** The cook's side of Recipe Import for pasted text. Choose Import from the recipes page, paste, check and correct the proposal in Import Review alongside the original, and create the recipe. (DEC-103, DEC-105, DEC-106, DEC-108)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-60. **Enables:** FEAT-62, FEAT-63.

**Status:** Shipped 2026-10-04.

**Files:**
- `frontend/src/routes/_authed/recipes/import.index.tsx` and `import.$draftId.tsx` (new, thin shells)
- `frontend/src/routes/-components/recipe-import-page.tsx` and `recipe-import-review-page.tsx` (both new)
- `frontend/src/components/recipe-editor/` (Estimate marks, original lines, pending new-ingredient and new-source rows, pickers and step chips taking `{ id } | { newKey }`, a stable key on draft rows)
- `frontend/src/hooks/use-recipe-draft.ts` (by-draft-id mode)
- `frontend/src/lib/` (mapping a proposal into editor sections, building the create input, the Estimate-mark helper)
- `frontend/src/routes/-components/recipes-page.tsx` (Start blank / Import)
- e2e: a new import spec, with the backend on the `fake` adapter
- `README.md`

**Acceptance criteria:**
- "New recipe" on the recipes page offers Start blank (the existing flow, unchanged) and Import
- `/recipes/import` takes pasted text, shows a working state during the import, then opens Import Review
- `/recipes/import` lists imports in progress, newest first, each of which can be resumed or discarded
- Text holding several recipes shows their names, and picking one continues the import
- Not a recipe shows "Couldn't find a recipe in that". A timeout or provider failure says to try again, and the pasted text is kept
- Import Review shows the pasted text alongside the proposal, and every section uses the editor's own controls
- The reader's notes show at the top of Import Review
- Each ingredient row shows its original line beneath it
- Estimates are marked, with converted and nominal quantities worded differently, and editing a field clears its mark
- A row pointing at a proposed new ingredient shows it as new, with name, category, unit, plant and shelf life editable in place, and can be switched to an existing ingredient through the combobox
- Step chips and the step-ingredient picker include proposed new ingredients
- A proposed new source shows as new and can be switched to an existing one
- Edits autosave, and closing and reopening resumes the import from `/recipes/import`
- "Create recipe" opens the new recipe page, and the import leaves the in-progress list. `INGREDIENT_NAME_TAKEN` shows on the row concerned
- If any nutrition Estimate is left at "Create recipe", the new recipe's page shows "· estimated"
- Discard asks for confirmation, then deletes the import
- An import draft never appears on `/recipes/new`
- Import is disabled while offline
- The Import page and Import Review work at phone width and pass the axe scan

**Implementation notes:**
- Map the proposal into the editor's sections once, on first open, and autosave the sections from then on (DEC-108). Imported steps start with `followsText: false`, so the editor's text matcher doesn't overwrite the reader's step links.
- Row keys must survive autosave and reload, because Estimate marks and original lines are held by key.
- Build the create input from the editor sections, not from the stored proposal.
- Consider a throwaway prototype of the phone layout (the `prototype` skill) at kick-off: the original alongside the proposal is the hard part on a narrow screen.
- Route files stay thin shells (AGENTS.md).

**Manual verification:**
1. With a real API key, paste a recipe from a website's print view. Import Review opens within the time limit, with "2 tbsp olive oil" in millilitres under its original line.
2. Correct one quantity and its Estimate mark goes. Close the tab, reopen `/recipes/import` and resume: the correction is still there.
3. Create the recipe. It opens, it's in the planner's picker, and a proposed new ingredient is now on the ingredients page.
4. Start another import and discard it. No recipe or ingredient is created.
5. At phone width, check you can read the original and correct the proposal without sideways scrolling.

**Common gotchas:**
- Import Review changes shared editor components to take `{ id } | { newKey }`. The edit page must behave exactly as before.
- `baseServings` is required. If it's an Estimate, it must show as one.

**Definition of done:**
- Tests cover:
  - Mapping a proposal into sections, and building the create input from them, including the nutrition flag.
  - The Estimate helper, and a mark clearing on edit.
  - The Import page: working, several recipes, not a recipe, try again, offline, the in-progress list.
  - Import Review: notes, original lines, marks, pending ingredients and sources, step chips with pending ingredients, resume and discard.
  - The recipes-page choice, and the edit page unchanged.
  - e2e on the `fake` adapter: paste, review, correct and create; resume after a reload; discard; an axe scan of Import Review.
- Commit: `feat(recipes): import a recipe from pasted text and review it before saving`
- Gate check: manual verification steps 1–3 against a local database with a real API key.

---

### FEAT-62 — Recipe Import from images, keeping the originals

**Goal:** A cook imports a recipe from 1–8 screenshots, photos or scans. The images go straight from the browser to Cloudinary and are kept with the saved recipe, which links to them as "View original". (DEC-107, DEC-109)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-61, FEAT-18 (Cloudinary signing). **Enables:** none specifically.

**Status:** Shipped 2026-10-04.

**Files:**
- `shared/src/schemas/uploads.ts` (imports preset), `shared/src/schemas/recipe-imports.ts` (image input), `shared/src/schemas/recipes.ts` (originals on `get`)
- `backend/src/trpc/procedures/uploads.ts` (import credentials), `backend/src/lib/cloudinary.ts` (delivery URL, signed destroy)
- `backend/src/db/schema/recipe-import-originals.ts` (new), `backend/src/db/schema/index.ts`, one migration (new)
- `backend/src/trpc/procedures/recipe-imports.ts` (image input, Originals on create, deletion on discard), `backend/src/trpc/procedures/recipes.ts` (`get`), `backend/src/trpc/procedures/user.ts` (`deleteAccount`)
- `frontend/src/routes/-components/recipe-import-page.tsx` (image picker and upload), `recipe-import-review-page.tsx` (images alongside), `recipe-detail-page.tsx` ("View original")
- `docs/plan.md` (the new table), `README.md`

**Acceptance criteria:**
- The Import page takes 1–8 images (jpg, jpeg, png, webp or heic) from the camera or files, and refuses a ninth
- Images upload directly to Cloudinary's `loftys-larder/imports` folder, and the backend never receives image bytes
- A two-page spread imported as two images gives one proposal drawn from both
- An iPhone HEIC photo imports
- Import Review shows the images alongside the proposal, and each can be enlarged
- "Create recipe" keeps the images as Originals in their order, and the recipe page's "View original" opens them
- No import image becomes the recipe image
- Discarding an image import deletes its images from Cloudinary
- Deleting an account deletes the images of that user's import drafts after the deletion commits. A Cloudinary failure is logged and doesn't fail the deletion
- A soft-deleted recipe keeps its Originals, and they show again when it's restored

**Implementation notes:**
- The import procedure gives the reader Cloudinary delivery URLs with a transformation that caps the long edge and converts to JPEG, not the uploaded file. Adapters never sign or build URLs (DEC-109).
- "Several recipes" reuses the uploaded images for the second call.
- Decide the import upload size limit at kick-off: phone photos can exceed the 5 MB recipe-image limit.
- Household scope for Originals comes through the join to `recipes` (DEC-17).
- Amended at kick-off (2026-10-04):
  - The import upload limit is 10 MB per image, checked in the browser. As for recipe images, `max_file_size` can't be signed below Cloudinary's Pro plan, so the credential carries the limit and the Definition of Done's "size limit in the signature" reads as "size limit on the credential".
  - The import preset makes one JPEG rendition at upload (`c_limit,w_2576,h_2576,f_jpg,q_auto`; 2,576 px is the reader model's long-edge maximum). It's what the reader is sent and what Import Review and "View original" show.
  - Create recipe reads the image ids from the import's proposal, which the server wrote, rather than from the create input (DEC-108 amended). The ids are limited to the imports folder wherever they're read, because autosave sends the proposal back, and an image a saved recipe keeps is never destroyed.
  - Images upload when the cook presses Import, not when they're picked. The page keeps the uploaded ids, so "Try again" and the several-recipes pick don't upload them again. A failed import's images are orphans, as DEC-50 accepts.
  - Images stay in the order picked; to change it, remove one and add it again.
  - Account deletion waits for its destroy calls, each with a timeout, after the commit.
  - The reader files (`backend/src/lib/recipe-reader/`) change too: the request gains image URLs, and the `fake` adapter reads its markers from image ids.
  - "A two-page spread gives one proposal" and "an iPhone HEIC photo imports" need a real model, so they're manual verification steps 4 and 5. No new e2e spec: one would need Playwright to stand in for Cloudinary.
- Amended after shipping (2026-10-04): the limit went from 4 images to 8 (DEC-103 amended), so the Goal and the first criterion now say 1–8 and a ninth.

**Manual verification:**
1. On a phone, photograph a cookbook page and import it. Import Review shows the photo beside the proposal.
2. Create the recipe and tap "View original".
3. Start an image import and discard it. The image is gone from the Cloudinary media library.
4. Import a recipe that runs across a two-page spread as two images. Import Review shows one proposal drawn from both pages. (Added at kick-off.)
5. On an iPhone, import a HEIC photo straight from the camera roll. It uploads, and the proposal reads it. (Added at kick-off.)

**Common gotchas:**
- Never send images through tRPC as base64 (DEC-50).
- Cloudinary destroy calls are external. Keep them out of database transactions and run them after commit.

**Definition of done:**
- Tests cover:
  - Import credentials: folder, formats and size limit in the signature.
  - Starting an image import: delivery URLs passed to the reader, on the `fake` adapter.
  - Originals: written in order on create, returned by `get`, kept through soft delete.
  - Discard and account deletion calling destroy, with a failed destroy failing neither.
  - Frontend: the picker's limits, images in Import Review, "View original".
- Commit: `feat(recipes): import a recipe from photos and keep the originals`
- Gate check: manual verification steps 1–2, and 4–5 (added at kick-off).

---

### FEAT-63 — Recipe Import from a web link

**Goal:** A cook pastes a recipe page's link. The backend fetches the page and uses its schema.org `Recipe` data when it has some, and the model proposes the recipe with the link as its source. (DEC-107, DEC-109)

**Estimate:** 1–1.5 days. **Depends on:** FEAT-61. **Enables:** none specifically.

**Status:** Shipped 2026-10-04.

**Files:**
- `backend/src/lib/recipe-import/fetch-page.ts` (new: guarded fetch), `backend/src/lib/recipe-import/page-content.ts` (new: JSON-LD extraction and text fallback)
- `backend/src/trpc/procedures/recipe-imports.ts` (link input)
- `shared/src/schemas/recipe-imports.ts` (link input), `shared/src/schemas/errors.ts`
- `frontend/src/routes/-components/recipe-import-page.tsx` (link field), `recipe-import-review-page.tsx` (link alongside)
- `backend/package.json` only if HTML parsing needs a dependency. That's a stop-and-ask at kick-off
- Added at kick-off: `backend/src/lib/recipe-import/link-guard.ts` (new: the link and address checks, pure), the reader files (`backend/src/lib/recipe-reader/`: a `page` input, its prompt section, the `fake` adapter's markers), `backend/src/trpc/context.ts` and `backend/src/server.ts` (the fetcher on the context), and `frontend/src/components/recipe-import/original-input.tsx` (where Import Review's original panel lives)

**Acceptance criteria:**
- Pasting an https recipe link imports it, and the proposal's `sourceUrl` is the link
- A page with schema.org `Recipe` JSON-LD is imported from that data, and a page without it from its text
- Import Review shows the link alongside the proposal, opening in a new tab
- A link that isn't https, or that resolves to a private, loopback or link-local address (including after a redirect), is refused with `IMPORT_LINK_NOT_ALLOWED`
- A page that refuses the fetch, times out or is too large shows "Couldn't read that page. Paste the text or a screenshot instead." (`IMPORT_LINK_UNREADABLE`)
- The fetch and the model call together stay within the 75-second limit

**Implementation notes:**
- Check the address actually connected to, not only the first DNS answer, so DNS rebinding can't get past the guard. Re-check on every redirect, and follow only a small fixed number of them.
- JSON-LD may be an array, a `@graph` or nested, and `@type` may be an array. Look for `Recipe` in all of those.
- For the text fallback, strip scripts, styles and navigation, and cap the characters sent to the model.
- The fetch runs before the reader is called, outside the seam (DEC-109), and its time counts against the 75-second budget.
- Amended at kick-off (2026-10-04):
  - New dependency `htmlparser2` (ESM-only). It removes nested navigation and site chrome properly, prefers `<main>` or `<article>`, and decodes entities, which JSON-LD strings are full of.
  - The link as pasted, trimmed, becomes `sourceUrl` and is what Import Review shows. The reader is told the address the page was read from, after redirects.
  - Caps: 15 seconds for the whole fetch, at most 5 redirects, 5 MB of HTML counted after decompression, `text/html` or `application/xhtml+xml` only. Page content sent to the reader is capped at 20,000 characters, the paste limit, and the reader is told when it was cut.
  - The guard also refuses a link with a user name or password, or a port other than 443. IPv4 refuses every IANA special-purpose range, shared address space included. IPv6 allows only global unicast (2000::/3), which refuses Fly's private `fdaa::` network and IPv4-mapped addresses. A host is refused if any DNS answer is.
  - A `Recipe` counts only with ingredients or a method; otherwise the page falls back to text. Recipe nodes are pruned to the fields the reader needs (no reviews, ratings, images or video), and up to 10 different ones are sent, so "several recipes" works.
  - `IMPORT_LINK_NOT_ALLOWED` is `BAD_REQUEST`: "That link can't be imported. Use an https link to a public recipe page." `IMPORT_LINK_UNREADABLE` is `UNPROCESSABLE_CONTENT`, so a blocked page doesn't reach Sentry. Not a recipe, for a link, adds "If the page has one, paste the text or a screenshot instead."
  - The fetch sends an honest User-Agent, `LoftysLarder/1.0 (recipe import; +https://loftys-larder.co.uk)`. Sites that block it give the unreadable message.
  - One 75-second deadline covers the fetch and the read. A cook who leaves during the fetch gets the existing timeout.
  - Logs carry the link's host, never its path or query, plus the content kind, its length, whether it was cut, the redirect count and the fetch time.
  - The several-recipes pick fetches the page again. A link typed without a scheme is taken as https.
  - Import Review makes the link clickable only when it's https, because autosave sends the draft's input back.
  - The guard's tests run a real HTTPS server on loopback with a committed self-signed certificate (`backend/test/fixtures/page-fetch/`), with DNS and the address policy injected.

**Manual verification:**
1. Import a recipe link from a large recipe site. Import Review opens with the link as the source.
2. Import a link from a small blog that has no JSON-LD.
3. Try `https://localhost/` and `http://169.254.169.254/`. Both are refused.

**Common gotchas:**
- The SSRF guard is security-critical, so test it, including a public URL that redirects to a private one.
- Page text is untrusted input to the model (DEC-104).

**Definition of done:**
- Tests cover:
  - JSON-LD extraction: an array, a `@graph`, an array `@type`, and none.
  - The text fallback and its cap.
  - The guard: http, private, loopback, link-local and IPv6 equivalents refused; a redirect to a private address refused; size and time caps.
  - Starting a link import with the fetch faked, on the `fake` adapter.
- Commit: `feat(recipes): import a recipe from a web link`
- Gate check: manual verification steps 1 and 3.

---

### FEAT-64 — Document import: text, Markdown and saved web pages

**Goal:** A cook imports a recipe from a **Document** (`CONTEXT.md`) that's a text, Markdown or saved web page file. The Import page gains a Document mode and accepts a dropped file in every mode. A text or Markdown file opens in an editable text box and imports as pasted text. An HTML file is pruned in the browser and read on the server like a linked page, JSON-LD first, without a fetch. (DEC-111, DEC-103, DEC-107, DEC-109)

**Estimate:** 1–1.5 days. **Depends on:** FEAT-61 (Import page, Import Review), FEAT-62 (the Photos picker, which drops reuse), FEAT-63 (`readPageContent`, the reader's `page` input). **Enables:** FEAT-65.

**Status:** Shipped 2026-10-05.

**Files:**
- `shared/src/schemas/recipe-imports.ts`: the accepted Document extensions and caps, an `html` start input, the stored input (see Shapes), and the `html` input kind
- `backend/src/trpc/procedures/recipe-imports.ts`: the `html` input in `start` (read the content, find the source link, store the readable text); `toReaderInput`
- `backend/src/lib/recipe-import/page-content.ts`: export the readable-text extraction on its own, so Import Review gets text even when the reader got JSON-LD
- `backend/src/lib/recipe-import/page-source-link.ts` (new, pure): the source link from a saved page
- `backend/src/lib/recipe-reader/types.ts`, `anthropic-prompt.ts` and `fake.ts`: the `page` input's `url` becomes nullable, and the prompt says the page is a file the cook saved when there's no URL
- `backend/src/lib/recipe-import/import-images.ts`: parse the draft's input with the stored-input schema
- `frontend/src/routes/-components/recipe-import-page.tsx`: Document mode and the drop target
- `frontend/src/components/recipe-import/document-picker.tsx` (new): the picker, the file's name and size, and the "From `<file name>`" text box
- `frontend/src/lib/import-documents.ts` (new, pure): sorting a picked or dropped file into a Document kind, text decoding, and HTML pruning
- `frontend/src/components/recipe-import/original-input.tsx`: an HTML Document's file name, source link and readable text
- e2e: `e2e/specs/recipe-import.spec.ts` (a text file and an HTML file on the `fake` adapter)
- `docs/plan.md` (a "Document flow" paragraph beside the image and link flows), `README.md`
- Added at kick-off: `frontend/src/components/recipe-import/use-file-drop.ts` (new: the window drag-and-drop listeners), `frontend/src/components/recipe-import/import-image-picker.tsx` (its checks exported as `addImportImages`, its problems held by the page), `frontend/src/test/setup.ts` (`Blob.arrayBuffer`, which jsdom lacks), and an axe case for Document mode at phone width in `e2e/specs/a11y.spec.ts`. Added while implementing: `shared/src/lib/take-chars.ts` (see the notes below)

**Shapes** (code in `shared/src/schemas/recipe-imports.ts`; names provisional):
- **Accepted Documents:** `.txt`, `.text`, `.md`, `.markdown`, `.html` and `.htm`. Sort by extension first, then MIME type, because phones often report `.md` as `application/octet-stream` or nothing. FEAT-65 adds `.pdf`.
- **Start input:** the import input gains `{ kind: 'html', fileName, html }`. `fileName` is the base name, trimmed and capped at 255 characters. `html` is the pruned markup, capped at `RECIPE_IMPORT_HTML_MAX_LENGTH` (750,000) characters. Text and Markdown files use the existing `{ kind: 'text', text }`.
- **Stored input:** the proposal's `input` stops being the start input and gets its own schema, `recipeImportStoredInputSchema`. It's the same as the start input for `text`, `images` and `link`. For `html` it's `{ kind: 'html', fileName, sourceUrl: string | null, text }`, where `text` is the page's readable text, capped at 20,000 characters. The markup is never stored: autosave sends the proposal back on every edit. Every reader of `proposal.input` uses the stored schema (`readProposal`, `importImagePublicIds`, `get`, create recipe, the Import Review page).
- **Input kind:** `recipeImportInputKindSchema` gains `html`. The in-progress list and the "several recipes" wording (`INPUT_WORDS`) need a label for it, e.g. "Document".
- **Page modes:** the Import page's modes stop matching input kinds one to one. Its mode type becomes `text | images | link | document`, and Document mode sends `text` (a text or Markdown file) or `html` (FEAT-65 adds `pdf`). Keep "several recipes" and error wording keyed by the input kind sent.
- **Reader input:** `{ kind: 'page', url: string | null, format, content, truncated }`. A saved page passes its source link as `url`, or null.

**Acceptance criteria:**
- The Import page has a Document mode beside Paste text, Photos and Link. Its picker accepts `.txt`, `.text`, `.md`, `.markdown`, `.html` and `.htm`, and refuses any other file with "That file can't be imported. Use a text, Markdown or web page (.html) file."
- A Document file over 10 MB is refused before it's read: "That file is too big to import."
- A text or Markdown file opens in an editable text box headed "From `<file name>`", and Import sends it as pasted text. Import Review shows it as the original text, and the file isn't kept
- A text file longer than 20,000 characters loads its first 20,000, with the notice "Only the first 20,000 characters were loaded. Trim it to the recipe."
- A text file that isn't valid UTF-8 is read as Windows-1252, so "£" and "½" come through
- An HTML file is pruned in the browser: scripts other than `application/ld+json`, styles, SVG, `<noscript>`, `<iframe>`, `<template>` and comments are removed, except a "saved from url" comment. If what's left is still over the cap, it's refused with "That page is too big to import. Paste the recipe's text instead." The backend never receives the unpruned file
- An HTML file with schema.org `Recipe` JSON-LD is imported from that data, and one without from its text, as for a link. Not a recipe, for an HTML file, adds "If the page has one, paste the text or a screenshot instead."
- An HTML file's `sourceUrl` is its canonical link, otherwise its `og:url`, otherwise its "saved from url" comment, taking the first that's an https URL. With none, the proposal's own `sourceUrl` stands. The link is never fetched
- Import Review shows an HTML Document's file name, its source link if there is one (clickable only when https), and the page's readable text up to 20,000 characters
- "Several recipes" from an HTML file sends the pruned file again with the pick, without reading the file again
- A file dropped anywhere on the Import page is taken in every mode. A Document switches to Document mode. Images switch to Photos and join the picked images, up to 8, with the Photos picker's format and size checks. Two Documents, or a Document with images, are refused with "Drop one document, or up to 8 photos."
- Dropping is off while offline, as Import is, and the page shows where a file can be dropped while one is dragged over it
- An HTML import logs the input kind, the pruned size, the content kind, its length, whether it was cut, and the source link's host if there is one. It never logs the file name, the link's path or the content
- The Document mode works at phone width and passes the axe scan

**Implementation notes:**
- Read files with `File.arrayBuffer()` and decode with `TextDecoder`. For text, try UTF-8 with `fatal: true` (after stripping a BOM), and fall back to `windows-1252`. For HTML, use a BOM if there is one, otherwise the charset in the first 1,024 bytes' `<meta charset>` or `<meta http-equiv="Content-Type">`, otherwise UTF-8.
- Prune with `new DOMParser().parseFromString(html, 'text/html')`. A parsed document runs no scripts and loads nothing. Remove the elements listed above, then serialise the whole document, including any comment before `<html>`: each of `document.childNodes` in turn, a comment as `<!--…-->` and the root element by its `outerHTML`. Keep `<head>`, because the canonical link, `og:url` and JSON-LD often live there. Keep a comment that starts `saved from url=` (browsers write it before `<html>`, so walk the document's own child nodes as well as the element tree), and remove every other comment.
- The cap is on what reaches Fastify. Its default body limit is 1 MiB (no `bodyLimit` is set), so check in the browser that `new TextEncoder().encode(JSON.stringify(html)).length` is at most 900,000 bytes. The shared schema's 750,000-character cap is the server-side check, and Fastify's limit is the backstop. A saved page is mostly ASCII, so the two agree in practice.
- On the server, an `html` input skips the link guard and the fetch. It runs `readPageContent` on the markup, finds the source link with `page-source-link.ts` (using `htmlparser2`, already a dependency), and reads the readable text for the stored input, all under the same 75-second deadline. Set `header.sourceUrl` after `normaliseProposal`, as the link path does, but only when a source link was found.
- Text and Markdown files need no server change: they reach `start` as `{ kind: 'text' }`. The Markdown goes to the model as written, and `normaliseProposal` already strips markdown from what comes back (DEC-49).
- The drop target is the whole page: listen for `dragenter`, `dragover`, `dragleave` and `drop` on `window` while the Import page is mounted, with `preventDefault` so the browser doesn't open a file dropped outside the form. Route dropped images through the Photos picker's own validation; don't copy it.
- A saved page and its source link are untrusted input (DEC-104): https only, at most 2,000 characters, and never fetched.
- Route files stay thin shells (AGENTS.md).
- Amended at kick-off (2026-10-05):
  - The browser checks both caps: at most 750,000 characters and 900,000 bytes as JSON. A page the server's schema would refuse gets the "too big" message, not "try again".
  - `html` joins the input kinds, but the in-progress list shows no kind label, as it shows none today.
  - Document mode keeps its own file and text; switching modes carries nothing across, and picking or dropping another Document replaces the one loaded.
  - Drops are ignored, though still kept from the browser, while offline, while an import runs and while the several-recipes pick shows.
  - Sorting a drop: one Document goes to Document mode. A Document with any other file gives "Drop one document, or up to 8 photos." Images, with anything else among them, go to Photos through the picker's checks, which name each file they refuse. One file that's neither gives the Document refusal, and several give the drop refusal. The page stays in its mode for a refusal.
  - A saved page's stored `text` may be empty (a page that's all JSON-LD, or rendered by JavaScript). Import Review then says "This page has no readable text."
  - A relative or protocol-relative canonical link isn't an https URL, so the next candidate is tried.
  - The prompt marks a saved page with no known address `<recipe_page saved="true" …>`. With a URL, the reader leaves `sourceUrl` empty for the server to fill; without one, it gives the recipe's own address if the page shows it.
  - Import Review heads an HTML Document "Original document": the file name, the source link if any, then the readable text.
  - Logs carry `htmlChars` (the pruned size) beside the link path's `pageFormat`, `pageChars`, `pageTruncated` and `host`.
- Found while implementing (2026-10-05):
  - Postgres refuses a lone UTF-16 surrogate in jsonb, so text cut to a cap and stored in a draft (a loaded text file, a saved page's readable text, a file name) is cut with the new shared `takeChars`, which never splits an emoji. A cut that split one would have failed the draft insert.
  - Text files also honour a UTF-16 BOM, and their line endings become "\n". An HTML `<meta>` naming UTF-16 is read as UTF-8, as browsers do. A file name's extension is read after trimming, and a name ending in "." counts as having none, so its type decides.

**Manual verification:**
1. Save a recipe page from a large recipe site with the browser's "Save Page As… / Webpage, HTML only" and import the file. Import Review opens with the page's link as the source and its text alongside.
2. Save a small blog's recipe page with no JSON-LD and import it.
3. Export a recipe from a notes app as Markdown, trim it in the text box, and import it.
4. On a desktop, drag a photo onto the Import page in Link mode: it switches to Photos. Drag a saved page: it switches to Document. Drag two files of different kinds: it refuses.

**Common gotchas:**
- "Webpage, Complete" saves a folder of assets beside the `.html`. Only the `.html` is needed.
- A page saved from a JavaScript-rendered site may hold no recipe text. That gives "Couldn't find a recipe", with the paste-or-screenshot suggestion links get.
- Changing the proposal's `input` to the stored schema touches every place that reads it. Existing drafts (text, images, link) must still parse.

**Definition of done:**
- Tests cover:
  - `import-documents.ts`: sorting by extension and type, UTF-8 with the Windows-1252 fallback, charset sniffing, pruning (JSON-LD and `<head>` kept, the rest removed), and the size check.
  - `page-source-link.ts`: canonical, `og:url` and the saved-from comment in that order, and an http or malformed link skipped.
  - `start` with an `html` input on the `fake` adapter: JSON-LD and text paths, `sourceUrl` set only when a link was found, the stored input holding the file name, link and readable text but no markup, and several recipes.
  - Existing text, image and link drafts parse under the stored-input schema.
  - The Import page: Document mode, the text box with the notice, drops (a Document, images, mixed and two Documents refused, offline).
  - Import Review's original panel for an HTML Document.
  - e2e on the `fake` adapter: a text file and an HTML file imported, reviewed and created.
- Commit: `feat(recipes): import a recipe from a text, Markdown or saved web page file`
- Gate check: manual verification steps 1–4, step 1 through the real `anthropic` adapter (cross-cutting #22: the reader's `page` input changed).

---

### FEAT-65 — Document import: PDFs, kept as Originals

**Goal:** A cook imports a recipe from a PDF of up to 8 pages. The PDF goes straight from the browser to Cloudinary, and Claude reads it natively (its text and its page images), so a scanned PDF works too. Import Review shows the PDF's pages, and the saved recipe keeps the PDF as an Original that "View original" opens. (DEC-111, DEC-107, DEC-109)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-64 (Document mode, the stored input), FEAT-62 (import uploads, Originals, signed destroy). **Enables:** none specifically.

**Status:** Shipped 2026-10-05.

**Files:**
- `shared/src/schemas/uploads.ts`: the PDF import credential (`RECIPE_IMPORT_PDF_MAX_FILE_SIZE` = 10 MB, `allowed_formats: ['pdf']`, the imports folder, no transformation)
- `shared/src/schemas/recipe-imports.ts`: a `pdf` start input `{ kind: 'pdf', publicId }` and stored input `{ kind: 'pdf', publicId, pageCount }`; the `pdf` input kind; `RECIPE_IMPORT_PDF_PAGES_MAX` = 8; `.pdf` in the accepted Documents
- `shared/src/schemas/recipes.ts`: an Original on `get` becomes `{ url, format: 'image' | 'pdf' }`
- `shared/src/schemas/errors.ts`: `IMPORT_DOCUMENT_TOO_LONG`
- `backend/src/lib/cloudinary.ts`: the PDF's delivery URL, a page's JPEG URL, and `lookUpImportPdf(publicId, signal)` through the Admin API
- `backend/src/trpc/procedures/uploads.ts`: `getRecipeImportPdfCredentials`
- `backend/src/db/schema/recipe-import-originals.ts` (`format`), one migration (new)
- `backend/src/trpc/procedures/recipe-imports.ts`: the `pdf` input in `start` (look up, cap, reader); page URLs in `get`; the PDF kept as an Original on create; destroyed on discard
- `backend/src/lib/recipe-import/import-images.ts`: the draft's upload ids, images or the PDF, for discard and account deletion; rename it if it no longer reads right
- `backend/src/trpc/procedures/recipes.ts`: `get` returns each Original's format and URL
- `backend/src/trpc/procedures/user.ts`: account deletion destroys import PDFs too, if the shared helper doesn't already cover it
- `backend/src/lib/recipe-reader/types.ts`, `anthropic.ts`, `anthropic-prompt.ts` and `fake.ts`: a `pdf` input `{ kind: 'pdf', url }`, sent as a document block; the `fake` adapter reads its markers from the public id
- `backend/src/trpc/context.ts` and `backend/src/server.ts`: the PDF lookup on the context, injectable for tests
- `frontend/src/lib/import-documents.ts`: `.pdf`, the size check and the encryption check
- `frontend/src/lib/cloudinary-upload.ts`: an upload with the PDF credential, if the existing helper can't take it as it is
- `frontend/src/routes/-components/recipe-import-page.tsx` and `frontend/src/components/recipe-import/document-picker.tsx`: PDFs picked or dropped, uploaded on Import, and reused for "Try again" and the pick
- `frontend/src/routes/-components/recipe-detail-page.tsx` and the "View original" button: a PDF Original opens in a new tab
- `docs/plan.md` (the new column and the PDF flow), `OPERATIONS.md` (Cloudinary's PDF delivery setting), `README.md`
- Added at kick-off: `import-images.ts` is renamed `import-uploads.ts` (`importUploads`, `destroyImportUploads`, `importStoredInput`); `frontend/src/lib/domain-error.ts` (`getDomainErrorCause`, so the page can name the page count); `frontend/src/components/original-images.tsx` (where "View original" lives) and `frontend/src/components/recipe-import/original-input.tsx` (the PDF's pages in Import Review); `backend/test/helpers/context-deps.ts` (a default lookup)

**Shapes:**
- **Upload:** the browser posts to `https://api.cloudinary.com/v1_1/<cloud>/image/upload`. A PDF is an `image` resource in Cloudinary, and the existing endpoint and signing work for it.
- **Lookup:** `GET https://api.cloudinary.com/v1_1/<cloud>/resources/image/upload/<public_id>?pages=true` with Basic authentication (API key and secret, which the backend already holds). Read `format`, `bytes` and `pages`. `pages` is only reported when `pages=true` is sent.
- **Reader URL:** `https://res.cloudinary.com/<cloud>/image/upload/<public_id>.pdf`.
- **Page images:** `https://res.cloudinary.com/<cloud>/image/upload/pg_<n>,c_limit,w_2576,h_2576,q_auto/<public_id>.jpg`, for `n` from 1 to `pageCount`. `get` returns them as the import's `images`, so Import Review's existing `OriginalImages` shows them unchanged.
- **Originals:** `recipe_import_originals.format text NOT NULL DEFAULT 'image'`, with a CHECK for `image` or `pdf`. Existing rows become `image`. A PDF Original is one row at position 0. Confirm the column name and type at kick-off; the change itself was agreed at scoping (DEC-111).
- **Error:** `IMPORT_DOCUMENT_TOO_LONG` is `BAD_REQUEST` with cause `{ code: 'IMPORT_DOCUMENT_TOO_LONG', pageCount, maxPages }`, so the page can name the count. Add the code to `shared/src/schemas/errors.ts` beside the other import codes.
- **Anthropic request:** a `BetaRequestDocumentBlock` with `source: { type: 'url', url }` (`BetaURLPDFSource`), placed before the text block, as images are.

**Acceptance criteria:**
- The Document picker and drop accept a `.pdf` of up to 10 MB, and refuse a larger one in the browser. The refusal for an unaccepted file now reads "That file can't be imported. Use a PDF, text, Markdown or web page (.html) file."
- A password-protected PDF is refused in the browser before upload: "That PDF is password-protected. Save an unlocked copy, or screenshot the recipe."
- The PDF uploads directly to Cloudinary's `loftys-larder/imports` folder with its own signed credential, and the backend never receives its bytes
- Before calling the reader, the server looks the upload up in Cloudinary. More than 8 pages gives `IMPORT_DOCUMENT_TOO_LONG` (`BAD_REQUEST`), which the page shows as "That PDF has `<n>` pages; the most is 8. Save just the recipe's pages as a PDF, or screenshot them." An upload that isn't a PDF is refused as a bad request. Neither creates a draft
- The reader receives the PDF's delivery URL, and both a typed PDF and a scanned PDF give a proposal
- Import Review shows the PDF's pages as images, each of which can be enlarged
- "Try again" and "several recipes" reuse the uploaded PDF without uploading it again
- "Create recipe" keeps the PDF as an Original with format `pdf`. The recipe page's "View original" opens the PDF in a new tab. Image Originals behave as before
- Discarding a PDF import deletes the PDF from Cloudinary. Account deletion deletes the PDFs of that user's import drafts after the deletion commits, and a Cloudinary failure is logged and doesn't fail the deletion
- A soft-deleted recipe keeps its PDF Original, and it shows again when the recipe is restored
- The 75-second limit covers the lookup and the read together
- A PDF import logs the input kind, the page count and the size in bytes, never the file name or content

**Implementation notes:**
- **Before the first deploy**, turn on "Allow delivery of PDF and ZIP files" under Settings → Security in the Cloudinary console, and record it in `OPERATIONS.md`. Free accounts block PDF delivery by default. Without the setting, Anthropic can't fetch the PDF and every PDF import fails in production, while tests on the `fake` adapter still pass. Page JPEGs are images, so they work either way.
- The page count comes from the lookup, never from the browser. The browser's upload response includes `pages`, but the server can't verify a number the client sends. The lookup also confirms the upload exists, is in the imports folder (the schema already checks the prefix) and is a PDF. The free plan allows 500 Admin API calls an hour. A lookup that finds nothing (404), or finds something that isn't a PDF, is `BAD_REQUEST` with no draft. Any other failure, a timeout included, is the existing try-again error. Give the lookup its own short timeout (10 seconds) inside the 75-second deadline.
- Store `pageCount` in the stored input, so `get` builds page URLs without another lookup. "Several recipes" calls `start` again, which looks the PDF up again; that's cheap.
- The encryption check reads the file in the browser and looks for `/Encrypt` in the trailer dictionary near the end of the file (the last 2 KB, and the first 2 KB for linearised files). It's a courtesy, not a guarantee. An encrypted PDF that gets through gives the provider's 400, which stays `IMPORT_REQUEST_REJECTED` so it reaches Sentry.
- The PDF credential has no eager transformation. The image import preset's `c_limit,…,f_jpg` would make a JPEG of page 1, which nothing uses.
- Read the `claude-api` skill before changing the `anthropic` adapter. Claude reads each PDF page as text and as an image: about 1,500–3,000 text tokens per page plus the image, so a page costs more time and money than a photo. Claude's own limits (32 MB and 600 pages per request) are far above this feature's caps.
- 8 pages is provisional. Manual verification step 3 times a real 8-page PDF, and FEAT-87 tunes the cap.
- Create recipe reads the PDF's public id from the stored input in the draft it deletes, as it does image ids (DEC-108 amended), and keeps it only if it's in the imports folder. A public id kept as an Original is never destroyed, whatever a draft says (DEC-107).
- The existing signed destroy (`image/destroy`) deletes a PDF, because a PDF is an `image` resource.
- Household scope for Originals still comes through the join to `recipes` (DEC-17).
- Amended at kick-off (2026-10-05):
  - `format` is a pgEnum, `recipe_import_original_format` (`image`, `pdf`), `NOT NULL DEFAULT 'image'`, as `recipe_drafts.kind` is. Migration `0025_recipe_import_original_format.sql`.
  - The server also refuses a PDF over 10 MB, from the lookup's `bytes`, because Cloudinary can't enforce the size on this plan.
  - A PDF refused after upload (too long, not a PDF, too big) is left in Cloudinary as an orphan, as a failed image import's images are (DEC-107).
  - An upload that isn't there, isn't a PDF or is too big is a plain `BAD_REQUEST` with no domain code, so the page shows "The import didn't work. Try again." Only tampering reaches it.
  - The lookup has its own 10 seconds inside the 75. Either running out is `IMPORT_TRY_AGAIN` with reason `timeout`; any other failure that isn't a 404 is reason `unavailable`. The rate limit is spent before the lookup, as for links.
  - Logs carry `pdfPages`, `pdfBytes` and `lookupMs`; a too-long PDF logs its page count with the outcome `IMPORT_DOCUMENT_TOO_LONG`.
  - The lookup sits on the context as `recipeImport.lookUpPdf`, beside `fetchPage`.
  - Import Review heads a PDF "Original document" and shows its pages through `OriginalImages`. It has no link to the PDF itself.
  - Wording: "Uploading the PDF…", "Couldn't upload the PDF. Try again.", "That PDF has more than one recipe. Which one?", and the picker's "A PDF, text, Markdown or web page (.html) file…". Not a recipe, for a PDF, is the plain "Couldn't find a recipe in that."
  - The encryption check reads the first and last 2 KB for `/Encrypt`. There's no `%PDF-` check: Cloudinary refuses an upload that isn't a PDF.
  - The `fake` adapter reads its image markers from the PDF's URL and names its candidate "PDF Recipe".
  - No PDF e2e: it would need a faked Cloudinary upload and lookup.
- Found while implementing (2026-10-05):
  - The prompt gained a short "PDFs" section: read the pages together, read a scanned page as a photo, ignore running headers, footers and page numbers, and take a web address a browser printed in a header or footer as `sourceUrl`.
  - The `pdf` inputs reuse `recipeImportImagePublicIdSchema`, since a PDF is an image resource in Cloudinary.
  - A PDF the lookup reports without a page count is `IMPORT_TRY_AGAIN` (`unavailable`).
  - The page keeps the uploaded PDF's id with the `File` it came from, so choosing another PDF uploads that one.
  - On a recipe page, "View original" for a PDF is a link styled as the button, read out as "View original (PDF, opens in a new tab)".

**Manual verification:**
1. Import a typed PDF of 2–3 pages, such as a recipe page saved with "Print → Save as PDF". Import Review shows its pages beside the proposal.
2. Import a scanned PDF of a cookbook page. A proposal comes back.
3. Import a real 8-page PDF through the real `anthropic` adapter and record the time against the 75-second limit in the session notes.
4. Try a 9-page PDF (refused after upload, with no draft) and a password-protected PDF (refused before upload).
5. Create a recipe from a PDF and tap "View original" on a phone and on a desktop. The PDF opens in a new tab.
6. Discard a PDF import. The PDF is gone from the Cloudinary media library.

**Common gotchas:**
- Never send a PDF through tRPC as base64, and never download it into the backend (DEC-50, DEC-109).
- Cloudinary calls are external. Keep the lookup and destroy calls out of database transactions.
- A PDF is untrusted input to the model (DEC-104).
- The `fake` adapter never fetches the PDF, so only a real call shows whether the delivery setting is on.
- Page images are made on the fly (`pg_<n>`), not at upload. If the Cloudinary account has "Strict transformations" on, allow that transformation in the console or make the pages eagerly at upload instead.

**Definition of done:**
- Tests cover:
  - The PDF credential: folder, format and size limit.
  - The lookup: the request shape (with `fetch` faked), pages read, more than 8 refused, not a PDF refused, a failure mapped to try again, and its time counted against the deadline.
  - `start` with a `pdf` input on the `fake` adapter: the delivery URL passed to the reader, and `pageCount` stored.
  - The `anthropic` adapter's request with a PDF, with the SDK's HTTP layer faked.
  - `get`: page image URLs for a PDF import.
  - Originals: `format` written on create, existing rows `image`, returned by `recipes.get`, kept through soft delete.
  - Discard and account deletion destroying a PDF, with a failed destroy failing neither.
  - Frontend: the encryption check, the size limit, the upload with the PDF credential, page images in Import Review, and "View original" opening a PDF.
- Commit: `feat(recipes): import a recipe from a PDF and keep it as an original`
- Gate check: manual verification steps 1–5, after the Cloudinary setting is on.

---

### FEAT-66 — Health scoring: the `RecipeScorer`, scores after each save, and the score on recipe cards and the recipe page

**Goal:** A model scores a recipe from 1 to 10, with a summary and an optional Suggestion. The browser scores a recipe automatically after Save & Finish and after an import's "Create recipe". A cook can Score or Rescore from the recipe page. The score shows on recipe cards and the recipe page as an AI health score. (DEC-112, DEC-101, DEC-109, DEC-110)

**Estimate:** 2 days. **Depends on:** FEAT-57 (storage and staleness), FEAT-58 (nutrition), FEAT-60 (the model-feature helpers). **Enables:** FEAT-67 to FEAT-71, and FEAT-86.

**Status:** Shipped 2026-10-07.

**Files** (names provisional until kick-off):
- `backend/src/lib/recipe-scorer/` (new): the `RecipeScorer` interface, the `anthropic` adapter and its prompt, the `fake` adapter, and choosing an adapter from config, laid out like `recipe-reader/`
- `backend/src/lib/health-score/` (new): building the scorer's request from a recipe, used both before the call and again before the write, and `normaliseHealthScore`
- `backend/src/trpc/procedures/health-scores.ts` (new: `score`, `due`), `backend/src/trpc/router.ts`
- `backend/src/trpc/procedures/recipes.ts`: `get` returns `suggestion`
- `backend/src/db/schema/recipe-health.ts` and one migration (new): `suggestion text NULL`
- `backend/src/config.ts` (`HEALTH_SCORE_ADAPTER`, `HEALTH_SCORE_MODEL`, `HEALTH_SCORE_EFFORT`, `HEALTH_SCORE_SINCE`), `fly.toml`, `backend/.env.example`, `docs/secrets-checklist.md`
- `backend/src/plugins/rate-limit.ts` (the score limit), `backend/src/trpc/context.ts` and `backend/src/server.ts` (the scorer and the limit on the context)
- `shared/src/schemas/health-scores.ts` (new: the shapes below), `shared/src/schemas/recipes.ts` (`suggestion` on `get`), `shared/src/schemas/errors.ts`, `shared/src/index.ts`
- `frontend/src/components/health-score-chip.tsx` and `frontend/src/components/recipe-health-score.tsx` (both new)
- `frontend/src/hooks/use-health-scoring.ts` (new): scores a list of recipe ids one at a time and holds which are being scored, in a context above the routes, so the recipe page and cards can show "Scoring…" after the edit page has navigated away (DEC-09)
- `frontend/src/components/recipe-card.tsx`, `frontend/src/routes/-components/recipe-detail-page.tsx`, `recipe-edit-page.tsx` (after Save & Finish) and `recipe-import-review-page.tsx` (after "Create recipe")
- `docs/plan.md` (the column), `README.md`

**Shapes** (code in `shared/src/schemas/health-scores.ts`; names provisional):
- **Scorer request:** `{ recipe: { name, kind, baseServings, lines, steps, nutrition, nutritionIsEstimated }, base: { lines, steps } | null }`. A line is `{ name, quantity, unit, prepType, isOptional }`, and a step is its text. `base` is set only for a serving variation.
- **Scorer outcome:** `{ kind: 'candidate', candidate }` or `{ kind: 'refused' }`, with usage `{ model, inputTokens, outputTokens }`. Timeout and provider-unavailable are typed errors, as for the reader.
- **Normalised result:** `{ score, summary, suggestion }`: an integer from 1 to 10, plain text of at most 300 characters, and plain text of at most 200 characters or null.
- **`healthScores.score({ recipeId, rescore })`** returns `{ outcome, healthScore }`, where the outcome is one of:
  - `scored`: a score was written.
  - `current`: the score was already current and `rescore` was false, so there was no model call.
  - `changed`: the recipe changed during the call, so nothing was written.
  - `nothing_to_score`: the recipe has no ingredient lines, so there was no model call.
- **`healthScores.due({ recipeId? })`** returns the ids of recipes needing a score, each with a reason: `not_scored`, `out_of_date` or `older_scorer` (scored before `HEALTH_SCORE_SINCE`).
  - With a `recipeId`: that recipe and, for a base, its serving variations.
  - Without: every recipe in the household that isn't soft-deleted (FEAT-67).
  - A recipe with no ingredient lines is never due.
- **Errors:** `HEALTH_SCORE_RATE_LIMITED` (`TOO_MANY_REQUESTS`, with the seconds until retry), `HEALTH_SCORE_TRY_AGAIN` (a timeout, a provider failure or a result the normaliser refused), and `HEALTH_SCORE_NOT_SCORED` (every model refused). None of them writes.

**Acceptance criteria:**
- `score` on an unscored recipe writes its row: a score from 1 to 10, the summary, the Suggestion or null, the model that answered, `scored_at`, and `is_stale = false`
- Rescoring an out-of-date score replaces it and clears `is_stale`
- Without `rescore`, a recipe with a current score gets it back with no model call
- If the recipe is edited while its score is being made, the result is discarded and the recipe keeps the score it had, or none
- A recipe with no ingredient lines is never sent to the model, and its page says "Add ingredients to get a health score"
- A soft-deleted recipe isn't scored and keeps any score it has
- A serving variation's request includes its base's lines and steps. A base or standalone recipe's request has no base
- Description, tags, times, cost, source, tips, safety notes, prep-ahead marks, image and plant points are never sent
- Every result passes through the normaliser. An out-of-range score, text that's too long or a malformed result gives `HEALTH_SCORE_TRY_AGAIN` and writes nothing. Markdown is stripped
- A refusal from every model gives `HEALTH_SCORE_NOT_SCORED`. A timeout or provider failure gives `HEALTH_SCORE_TRY_AGAIN`. Neither writes
- More than 30 `score` calls per user per hour are refused with `HEALTH_SCORE_RATE_LIMITED`
- After Save & Finish, the browser scores whichever of the recipe and its serving variations `due` returns, one at a time, without the cook waiting. After an import's "Create recipe", it scores the new recipe. Nothing is scored while offline
- Recipe cards show a "7/10" chip named as an AI health score. It's muted with "out of date" when stale, and there's no chip when the recipe is unscored
- The recipe page has a health score section after "Nutrition per serving" with the score, the summary, the Suggestion when there is one, when it was scored and by which model, and Rescore
  - An unscored recipe shows "Not scored yet" with Score
  - While a score is being made, the section shows "Scoring…"
  - Score and Rescore are off while offline
- The score is never called an estimate, and every score uses the same neutral colour
- `recipes.get` returns `suggestion`, and `recipes.list` is unchanged
- Changing `HEALTH_SCORE_ADAPTER` or `HEALTH_SCORE_MODEL` changes the scorer with no code change, and config refuses `fake` in production
- Each `score` call logs `reqId`, the recipe id and kind, the line count, adapter, model, tokens, latency and outcome through the shared usage logger (feature `health_score`). It never logs recipe text, the summary or the Suggestion

**Implementation notes:**
- Read the `claude-api` skill before writing the `anthropic` adapter. Use structured outputs, since the schema has three fields (DEC-109 amended). Opus 5.5 can't turn thinking off, so set `HEALTH_SCORE_EFFORT` explicitly (default `low`). Turn on the server-side refusal fallback as the reader does, and record the model that answered.
- **The prompt** carries DEC-112's rubric:
  - judge one serving as eaten, against all food, anchored to UK guidance;
  - plant variety is a minor factor, judged from the ingredient lines;
  - trust estimated nutrition less;
  - leave optional lines out;
  - a Suggestion is one change that keeps the dish recognisable, and there's none when nothing is worth suggesting.

  The prompt file's header comment says to change `HEALTH_SCORE_SINCE` with any prompt change.
- **Order of work in `score`:**
  1. The cheap checks: soft-deleted, no lines, current.
  2. The rate limit. Every call counts, as for imports.
  3. Build the request.
  4. Call the scorer outside any transaction.
  5. Normalise the result.
  6. Inside `withTransaction`, build the request again with the same code and compare it with what was sent. Write only if they're equal. Quantities compare as numbers (FEAT-57).
- The time limit is 45 seconds, with the adapter's retries inside it. Confirm it at kick-off (DEC-112).
- Every read is scoped by `CURRENT_HOUSEHOLD_ID` (DEC-17). `recipe_health_scores` is scoped through the join to `recipes`.
- A base's Save & Finish already marks its variations stale (`markHealthScoreStale`), so `due({ recipeId })` returns them, and the browser scores each.
- When a score lands, invalidate that recipe's `recipes.get` and `recipes.list`.
- **Confirm at kick-off:** the `score` and `due` names and outcomes, the error codes, the 45-second limit, whether the server's "which need a score" answer comes from `due` or from the save itself, and where the scoring context sits.
- No new dependency.
- Amended at kick-off (2026-10-07):
  - **Names and outcomes:** `healthScores.score` and `healthScores.due` stand. `score` gains a fifth outcome, `deleted`, for a soft-deleted recipe: no call, no write, and its score comes back.
  - **Current** means not stale and scored on or after `HEALTH_SCORE_SINCE`. So automatic scoring and "Score them", which send `rescore: false`, update an older scorer's score.
  - **The rate limit** counts only calls that get past the cheap checks (`deleted`, `nothing_to_score`, `current`). `changed` and every error count.
  - **A variation's request** carries its base's servings: `base: { baseServings, lines, steps } | null`. The model needs it to work out one base serving.
  - **"No ingredient lines"** counts a variation's base's lines too. The recipe page asks for ingredients only when a recipe with no base has none.
  - **`recipes.get`** returns `model` as well as `suggestion`. The page shows it as a name, "Claude Opus 5.5" (it showed the stored id until 2026-12-23).
  - **`HEALTH_SCORE_SINCE`** is an ISO date in `fly.toml`. It's required in production and defaults to `2026-10-07` elsewhere. A score whose London day (`todayInLondon(scoredAt)`) falls before it is from an older scorer. No `dateUtils` change.
  - **Errors:** the three codes stand. `HEALTH_SCORE_TRY_AGAIN` carries a `reason` of `timeout`, `unavailable` or `invalid_result`. A fourth code, `HEALTH_SCORE_REQUEST_REJECTED` (`INTERNAL_SERVER_ERROR`, provider details logged), covers a request the provider refuses outright, as `IMPORT_REQUEST_REJECTED` does.
  - **Shared helpers:** the reader's provider-error sorting moved into `model-features/anthropic-errors.ts`, and the refusal-fallback beta into `anthropic-client.ts`. Both adapters use them, and each seam keeps its own error classes.
  - **The 45-second limit** stands.
  - **"Which need a score"** comes from `due`. "Create recipe" goes through it too.
  - **The scoring context** sits in `AuthedLayout`, above both shells.
  - **The browser's queue:**
    - One call at a time across the app.
    - A recipe is queued once, and a cook's Rescore wins.
    - A recipe saved again while it's being scored is scored again.
    - "Scoring…" shows for queued and in-flight recipes.
    - Going offline drops whatever is left.
    - Automatic failures say nothing.
    - Each outcome invalidates that recipe's `recipes.get` and `recipes.list`.
  - **A cook's Score or Rescore** shows a message when it fails:
    - Rate limited: "You've scored a lot of recipes recently. Try again in N minutes."
    - Try again or request rejected: "The score didn't work. Try again."
    - Not scored: "This recipe couldn't be scored."
  - **A soft-deleted recipe's page** shows its score, with no Score or Rescore.
  - **The chip:**
    - Reads "7/10", and screen readers hear "AI health score 7 out of 10".
    - Sits in the card's meta row, outlined in the foreground colour.
    - Dashed and muted with "· out of date" when stale.
    - Shows "Scoring…" while the recipe is being scored.
  - **The `fake` adapter** scores 7 with a fixed summary and Suggestion. Markers in the recipe's name pick other outcomes: `[fake:refused]`, `[fake:timeout]`, `[fake:unavailable]`, `[fake:invalid]`, `[fake:rejected]`, `[fake:no-suggestion]`.
  - **The normaliser** strips markdown, then checks. `7.0` passes and `7.5` is refused. An empty Suggestion becomes null. Text that's too long is refused, not cut.
  - **An accepted gap:** an edit that commits between the transaction's re-read and its write could be stored as a current score. Closing it would need a row lock, which DEC-36 rules out.
- Found while implementing (2026-10-07):
  - Usage logs use the feature name `health-score`, to match `recipe-import`, rather than `health_score`. They also carry `rescore` and, on `scored`, the score.
  - The scoring context had to sit above `AuthedLayout`'s switch between the phone and desktop shells. Inside a shell, crossing `lg` would have dropped the queue.
  - A cook's Score that the server answers with `nothing_to_score` (a variation whose base has no lines either) shows "Add ingredients to get a health score."
  - e2e gained a `setHealthScore` fixture. The a11y fixture stores two scores, one out of date, so the recipe browse scan covers the chip.

**Manual verification:**
1. With a real API key, Score a recipe that has nutrition, from its page. A score, summary and Suggestion appear. Record the time and tokens in the session notes. This is cross-cutting #22's real call before the first deploy.
2. Consistency check until FEAT-86: score a salad, a lasagne and a fry-up three times each with Rescore, and record the scores in the session notes. Each recipe's scores should be within a point of each other, and the salad should score above the fry-up.
3. Change an ingredient amount and Save & Finish. The recipe page shows "Scoring…", then a current score.
4. Edit a base with serving variations and Save & Finish. Each variation gets a new score.
5. Import a recipe and "Create recipe". It's scored with no further step.
6. At phone width, check the recipe page section and the card chip fit.

**Common gotchas:**
- A new write path that changes what's scored still calls `markHealthScoreStale` (cross-cutting #21).
- Never hold a transaction open across the model call.
- Model output is untrusted. The normaliser is the gate, and the summary and Suggestion render as plain text (DEC-49).
- A Health Score isn't an Estimate: don't reuse the Estimate mark or its wording.
- The `fake` adapter can't catch a provider's limits, so manual step 1 is the real call (cross-cutting #22).

**Definition of done:**
- Tests cover:
  - The normaliser: range, lengths, a null Suggestion, markdown stripped, a malformed result refused.
  - Building the request: each recipe kind, a variation with its base, optional lines, and nothing extra sent.
  - Choosing an adapter: config picks it, and `fake` is refused in production.
  - The `anthropic` adapter, with the SDK's HTTP layer faked: the request shape, structured output, a refusal, an abort.
  - `score` on the `fake` adapter: a new score; a rescore clearing `is_stale`; `current` with no call; `changed` discarding the result; `nothing_to_score`; a soft-deleted recipe; the rate limit; try again and not scored writing nothing; household scope.
  - `due`: one recipe, a base with its variations, `HEALTH_SCORE_SINCE`, no ingredient lines, soft-deleted recipes.
  - Frontend: the chip (scored, out of date, unscored); the recipe page section in each state and offline; scoring after Save & Finish and after "Create recipe"; nothing scored while offline.
  - e2e on the `fake` adapter: Save & Finish leads to a score on the recipe page, and an axe scan of a recipe page with a score.
- Commit: `feat(recipes): score a recipe's health with a model after each save`
- Gate check: manual verification steps 1–3 against a local database with a real API key.

---

### FEAT-67 — Scoring existing recipes: "Score them" on Settings

**Goal:** Settings shows how many recipes need a health score and scores them from the browser, two at a time, until they're done or the hourly limit stops the run. It also picks up scores from an older scorer after `HEALTH_SCORE_SINCE` changes. (DEC-112)

**Estimate:** 0.5–1 day. **Depends on:** FEAT-66. Best after FEAT-86: if that changes the scoring model, every score made before it goes out of date. **Enables:** none specifically.

**Status:** Shipped 2026-12-26.

**Files:**
- `frontend/src/routes/-components/settings-page.tsx`, `frontend/src/components/health-score-backfill.tsx` (new)
- `frontend/src/hooks/use-health-scoring.ts`: two calls in flight, and Stop
- `backend/src/trpc/procedures/health-scores.ts`: only if `due` needs counts beyond its ids and reasons

**Acceptance criteria:**
- Settings has a Health scores section showing how many recipes aren't scored, are out of date, or were scored by an older scorer, or saying that every recipe has a current score
- "Score them" scores those recipes two at a time, showing progress ("12 of 41") with a Stop button
- Recipes with no ingredient lines, and soft-deleted recipes, are never counted or scored
- At the hourly limit, the run stops and says how many are left and when it can carry on. Running it again later carries on with the rest
- A recipe that fails to score is skipped and counted as failed, and the run carries on
- Leaving Settings or closing the tab stops the run after the calls in flight. Nothing carries on at the server
- After `HEALTH_SCORE_SINCE` moves later, every earlier score counts as from an older scorer here, and nowhere shows those scores as out of date
- "Score them" is off while offline
- The section works at phone width and passes the axe scan

**Implementation notes:**
- The browser drives the run: one `healthScores.score` call per recipe, without `rescore`, with two in flight. There's no background work and no new table (DEC-112, which settles cross-cutting #22's named trigger for scoring).
- Take the list from `due` when the run starts. A recipe edited during the run is scored by its own Save & Finish anyway, and `score` returns `current` for it.
- The 30-an-hour limit is shared with automatic scoring and Rescore, so a run can use the whole hour's allowance. Say so beside the button.
- An older scorer's score keeps showing normally on cards and the recipe page until it's rescored.

**Manual verification:**
1. With a real key and a few unscored recipes, run "Score them". Afterwards, each of their cards on the recipes page shows a score.
2. Set `HEALTH_SCORE_SINCE` to tomorrow's date and restart. Settings counts every earlier score as from an older scorer, and their recipe pages don't show them as out of date. Run it, then set the date back. Until you do, the scores made by the run still count as older, so the count only clears once the date is back.
3. With more than 30 recipes due, the run stops at the limit with a count left.

**Common gotchas:**
- Two people running it at once each use their own hourly allowance, and `current` keeps them from paying twice for one recipe.

**Definition of done:**
- Tests cover: the section's counts and its all-scored state; a run with two in flight; Stop; the limit stopping a run with a count left; a failure skipped; offline.
- Commit: `feat(recipes): score every recipe that needs a health score from settings`
- Gate check: manual verification steps 1 and 2.

---

### FEAT-68 — Ingredient edits put health scores out of date

**Goal:** Renaming a household ingredient or changing its unit puts the Health Score of every recipe using it out of date, along with those recipes' serving variations. (DEC-112, DEC-101, cross-cutting #21)

**Estimate:** 0.5 day. **Depends on:** FEAT-57; FEAT-66 for the effect to show. **Enables:** none specifically.

**Status:** Shipped 2026-12-26.

**Files:**
- `backend/src/lib/health-score-staleness.ts`: mark every recipe with a line using an ingredient
- `backend/src/trpc/procedures/ingredients.ts`: `update`

**Acceptance criteria:**
- Renaming an ingredient puts out of date the score of every recipe with a line using it, and the scores of those recipes' serving variations
- Changing an ingredient's unit does the same
- Changing only its category, plant flag or shelf life, or saving it unchanged, marks nothing
- The mark is made in the same transaction as the ingredient write
- No recipe is rescored automatically. Their pages show the score out of date, and Settings counts them

**Implementation notes:**
- Compare the stored name and unit with the new ones before writing. Any change to the name counts, including a change of case only.
- One `UPDATE` through a subquery on `recipe_ingredients`, scoped by `CURRENT_HOUSEHOLD_ID` (DEC-17). Variations are marked through `base_recipe_id`, as `markHealthScoreStale` already does for one recipe.
- Soft-deleted recipes are marked too. Their scores stay, out of date (DEC-21).
- Update the `AGENTS.md` convention line on health-score staleness when this lands.

**Manual verification:**
1. Rename an ingredient used by a scored recipe. The recipe page shows the score out of date, and Settings counts it.

**Common gotchas:**
- A future ingredient write that changes the name or unit, a merge for example, must mark too (cross-cutting #21).

**Definition of done:**
- Tests cover: a rename; a unit change; an unrelated field; an unchanged save; a variation marked through its base; household scope; a rolled-back write marking nothing.
- Commit: `feat(recipes): mark health scores out of date when an ingredient is renamed or its unit changes`
- Gate check: manual verification step 1.

---

### FEAT-69 — Health score filter on the recipes page

**Goal:** Filter the recipes page by a minimum Health Score, from the existing row of filter buttons. (DEC-112, DEC-100)

**Estimate:** 0.5 day. **Depends on:** FEAT-56, FEAT-66. **Enables:** none specifically.

**Status:** Shipped 2026-12-26.

**Files:**
- `shared/src/schemas/recipe-search.ts` (`minHealthScore`)
- `backend/src/trpc/procedures/recipes.ts` (`list`)
- `frontend/src/components/recipe-filters/*` (a new panel), `frontend/src/lib/recipe-filters.ts` (the URL)
- `e2e/specs/recipe-filters.spec.ts`

**Acceptance criteria:**
- A "Health score" filter button in the filter row offers Any, 6+, 7+, 8+ or 9+, each including the value itself
- While it's set, only recipes scoring at or above the value show. Unscored recipes are hidden, and out-of-date scores count
- The button fills in and names its value ("Health score: 7+"). Its panel has Clear, and "Clear filters" resets it
- It's hidden when no listed recipe has a score, as Tags, Source and Ingredients are when there's nothing to pick
- It combines with the other filters and the name search, and infinite scroll works under it
- It lives in the URL like the other filters, and a malformed value is dropped
- No sort control is added, and the Recipe Bank and slot-editor picker are unchanged

**Implementation notes:**
- One `score >= n` condition on the `recipe_health_scores` row `list` already joins, scoped through the recipe (DEC-17). A serving variation filters on its own score.
- `recipes.hasHealthScores` says whether any listed recipe has a score, and hides the button when none does.
- The URL and the input take 6, 7, 8 or 9 only.

**Manual verification:**
1. Pick 7+, open a recipe, then press Back. The filter and its results are restored.

**Definition of done:**
- Tests cover:
  - Backend: the filter's inclusive limit, unscored recipes hidden, out-of-date scores counted, and the filter combined with the others and the cursor.
  - Frontend: the panel, the button's label and the URL.
  - e2e: set the filter, open a recipe, and Back restores it.
- Commit: `feat(recipes): filter the recipes page by health score`
- Gate check: manual verification step 1.

---

### FEAT-70 — Health score on planner slot cards and the Recipe Bank

**Goal:** The planner shows each dish's Health Score chip in slot cards and on Recipe Bank cards. (DEC-112)

**Estimate:** 0.5 day. **Depends on:** FEAT-66 (the chip), FEAT-31 (the slot card), FEAT-40 (the bank). **Enables:** none specifically.

**Status:** Shipped 2026-12-27.

**Files:**
- `frontend/src/components/planner/slot-cell.tsx`, through the slot card's extension slots (cross-cutting #14)
- `frontend/src/components/planner/recipe-bank.tsx`
- `frontend/src/components/health-score-chip.tsx` (a compact size)
- `backend/src/trpc/procedures/plans.ts` (`get` returns each dish's `healthScore: { score, isStale } | null`) and its shared output schema

**Acceptance criteria:**
- Each dish in a slot card shows its score chip, number only, at every screen width. It's muted when out of date, and there's no chip when the dish is unscored
- Recipe Bank cards show the same chip
- The slot-editor picker, the shared combobox, is unchanged
- A new score shows on the planner without a reload
- Slot cards still fit at phone width, and the planner passes the axe scan

**Implementation notes:**
- Extend the slot card through its slots; don't rewrite it (cross-cutting #14).
- The chip's accessible name reads "AI health score 7 out of 10", plus "out of date" when stale.
- When a score lands, invalidate the plan query as well as the recipe queries.

**Manual verification:**
1. Open a plan with scored, out-of-date and unscored dishes, at phone width and at `lg`.

**Definition of done:**
- Tests cover: a slot card with scored, out-of-date and unscored dishes; a Recipe Bank card; `plans.get` returning scores.
- Commit: `feat(planner): show each dish's health score on slot cards and the recipe bank`
- Gate check: manual verification step 1.

---

### FEAT-71 — Day and plan Health Score in the planner

**Goal:** Each day row and the plan header show the average Health Score of the dishes eaten, weighted by eaten servings, beside the plant-points badges. (DEC-113)

**Estimate:** 0.5–1 day. **Depends on:** FEAT-41 (the plant-points badges), FEAT-66. **Enables:** none specifically.

**Status:** Shipped 2026-10-25.

**Files:**
- `backend/src/lib/health-score-average.ts` (new)
- `backend/src/trpc/procedures/health-scores.ts` (`forDay`, `forPlan`)
- `shared/src/schemas/health-scores.ts`
- `frontend/src/components/planner/health-score-average-badge.tsx` (new), `frontend/src/components/planner/planner-grid.tsx`, and the plan header

**Shapes:** `forDay(planId, date)` and `forPlan(planId)` return `{ average, notScored, includesOutOfDate }`. `average` is a number to one decimal place, or null when no scored dish is eaten. `notScored` is the number of eaten dishes with no score.

**Acceptance criteria:**
- The average weights each eaten dish's score by its `eaten` servings, to one decimal place. A dish scored 6 eaten by 2 and a dish scored 3 eaten by 2 give 4.5
- Items with `eaten = 0` weigh nothing. A plan-meal leftover counts. Eat out, takeaway, other leftovers and empty slots don't count
- Unscored dishes are left out and counted ("2 dishes not scored"). An out-of-date score counts and mutes the average
- With no scored dish eaten, there's no value to show
- The day badge sits on each day row and the plan badge in the plan header, beside the plant-points badges, labelled AI
- The badges update after slot edits and new scores without a reload
- Nothing is stored
- The planner works at phone width and passes the axe scan

**Implementation notes:**
- One SQL query per granularity: `sum(score * eaten) / sum(eaten)` over slot items joined to their recipe's score, scoped through the plan (DEC-17). Round in one place.
- No targets and no nutrient totals: the "Nutrition tracking against goals" non-goal keeps those exclusions (DEC-113).
- Invalidate both queries on slot mutations and when a score lands, as plant points does for slot mutations.

**Manual verification:**
1. Build a day with two scored dishes and known eaten servings, plus a takeaway. The day badge matches the hand calculation, and the takeaway doesn't count.

**Definition of done:**
- Tests cover: weighting and rounding; `eaten = 0`; a plan-meal leftover; each slot type; unscored dishes counted; an out-of-date score muting; no value; household scope; the badge's states.
- Commit: `feat(planner): show a day and plan health score`
- Gate check: manual verification step 1.

---

### FEAT-72 — Planner day cards at phone width

**Goal:** Below `md` (768 px) the planner shows one card per day instead of the days-by-occasions grid, so dish names fit and nothing scrolls sideways. At `md` and up the grid is unchanged. (DEC-115, DEC-53)

**Estimate:** 0.5–1 day. **Depends on:** FEAT-31 (the slot card), FEAT-40 (the planner's viewport gating), FEAT-41 (the plant-points badges). **Enables:** FEAT-70 and FEAT-71 place their chips and badges in the day card as well as the grid.

**Status:** Shipped 2026-10-24.

**Files:**
- `frontend/src/hooks/use-is-large-viewport.ts` (a private `useMinWidth`, and `useIsMediumViewport` beside `useIsLargeViewport`)
- `frontend/src/components/planner/planner-grid.tsx` (picks the layout; the table moves into an internal component)
- `frontend/src/components/planner/planner-day-card.tsx` (new)
- `frontend/src/routes/-components/planner-page.tsx` (a compact header below `md`)
- `e2e/specs/a11y.spec.ts` (the planner at phone width)

**Acceptance criteria:**
- Below `md`, each visible day is a card headed by its day label and plant-points badge, with one row per occasion: the occasion name, then the slot card
- At `md` and up the grid renders as before
- Each slot renders once, whichever layout shows; drag-and-drop between slots works in both
- Today's card is marked "Today", and the page scrolls to it once on load when today is in the visible range
- Below `md` the plan title is smaller and Shopping list is an icon button that keeps its accessible name
- At 375 px wide the planner doesn't scroll sideways and passes the axe scan in both themes

**Implementation notes:**
- Switch layouts with a media-query hook, not CSS `hidden`: both layouts mounted at once would register every slot's dnd-kit ids twice.
- The slot card is used unchanged inside the day card (cross-cutting #14).
- Today comes from `todayInLondon` (DEC-33). Scroll only on first mount, so edits don't jump the page.
- Trash-button, editor-sheet and "Move to…" changes are out of scope.

**Manual verification:**
1. On a phone, open a plan that includes today. The page lands on today's card, names aren't cut off, and nothing scrolls sideways.
2. Touch and hold a slot and drop it on another day's slot. It moves or swaps, and the list still scrolls normally.
3. Rotate the phone or resize across 768 px. The layout switches without a reload.

**Definition of done:**
- Tests cover: the layout at each width; every slot once; empty slots; today marked; the day badge; the compact header; the phone-width axe scan and no sideways scroll.
- Commit: `feat(planner): show one card per day at phone width`
- Gate check: manual verification steps 1–3.

---

### FEAT-73 — Cook mode: a gather screen, one method step per screen, and the screen kept awake

**Goal:** A cook can open a recipe in cook mode and work through it on a phone propped up in the kitchen. A gather screen with tick boxes on the scaled ingredients comes first, then one method step per screen in large type, with large Back and Next buttons. The screen stays on throughout, and nothing is stored. (DEC-116)

**Estimate:** 1–1.5 days. **Depends on:** FEAT-55 (portions and step chips), FEAT-31 (planner dish links). **Enables:** in-page step timers, if DEC-116's trigger is met.

**Status:** Shipped 2026-10-24.

**Files:**
- `shared/src/schemas/recipe-search.ts`: a `cookSearchSchema` with `servings` (as `recipeSearchSchema`) and `step`
- `frontend/src/routes/_authed/recipes/$recipeId.cook.tsx` (new, a thin shell)
- `frontend/src/routes/-components/cook-mode-page.tsx` (new)
- `frontend/src/components/cook-mode/` (new): the gather screen, the step screen, the step-list sheet
- `frontend/src/hooks/use-wake-lock.ts` (new)
- The step body (badge, text, chips, notes) moved out of `routes/-components/recipe-detail-page.tsx` into a component both pages use
- Entry points: `recipe-detail-page.tsx` ("Start cooking"), and the planner and home page dish links (`components/recipe-name-link.tsx`, `components/planner/slot-cell.tsx`, `routes/-components/index-page.tsx`), with the exact shape settled at kick-off

**Acceptance criteria:**
- The recipe page has a "Start cooking" button that opens `/recipes/$recipeId/cook` at the page's current `?servings=`
- A dish being cooked (`prepared > 0`) on the planner and the home page can open cook mode at `?servings=<prepared>`. A leftovers dish (`prepared = 0`) and a deleted recipe have no way in
- `?servings=` follows the recipe page's schema and fallbacks. `?step=` is a whole number from 0. A missing or malformed value opens the gather screen, and a step past the last opens the last step
- Step 0 is the gather screen: the recipe's ingredients, scaled as on the recipe page, each with a tick box. Ticks never block "Start", and they survive moving back and forth between steps
- Each later screen shows one method step in large type: its prep-ahead badge, its text with the recipe page's highlighting rules, its scaled ingredient chips, and its safety note and tip
- While scaled, a step that states an amount in its text shows the recipe page's note that those amounts are for the original servings
- Back and Next are large buttons fixed to the bottom of the screen. Next on the last step reads "Finish" and returns to the recipe page at the same servings. A "Next: …" line previews the following step's text, cut to one line
- "Step N of M" opens a list of every step. Choosing one goes to it
- Moving between screens replaces the history entry: browser Back leaves cook mode, and Forward returns to the same step
- The screen is kept on with the Screen Wake Lock API while cook mode is open, taken again when the page becomes visible, and let go on leaving. Where the API is missing or refused, cook mode works the same
- Reloading keeps the step and servings and clears the ticks. Nothing is written to the server or browser storage
- A serving variation walks through its own method only, as its recipe page shows it
- Each step change is announced to screen readers and moves focus to the step. Cook mode works at phone width in both themes and passes the axe scan

**Implementation notes:**
- Frontend only. Everything shown comes from `recipes.get`, so no procedure, schema change or migration.
- Reuse, don't copy: `scale-quantity`, `StepIngredientChips`, `StepInstruction`, `StepNoteCallout`, `PrepAheadBadge` and the chip-amount rules. Move the recipe page's step body into one shared component instead of writing it a second time.
- Step changes use `navigate({ search, replace: true })`, as the portions stepper does (DEC-98).
- The wake lock is released when the page is hidden, so take it again on `visibilitychange`. Release it on unmount. Treat a rejected request as unsupported, not an error for Sentry.
- Left and Right arrow keys move between steps on a keyboard. Swipe was added afterwards (DEC-116 amendment, 2026-10-24): it's horizontal only, ignores touches that start near the screen edges so the system's edge-swipe Back still works, and never leaves cook mode. Back and the Left arrow key on the gather screen close cook mode, as Exit does; a right swipe there does nothing.
- No `new Date()`: cook mode has no date logic.

**Agreed at kick-off (2026-10-24):**
1. Planner entry: a chef's-hat "Cook" icon link on each dish row of the slot card, beside its name, for a dish with `prepared > 0` (the user's choice over linking from the home page alone). The home page's meals carry the same link. Both use one `CookLink` component, and the dish link and cook link share `dishServingsSearch` (`lib/slot-display.ts`).
2. Cook mode has no app shell: `AuthedLayout` renders only the page on the cook route, so the header and bottom tab bar don't collide with the Back/Next bar. Cook mode has its own "Exit".
3. "Start cooking" is hidden for a recipe with no method, and for a soft-deleted recipe.
4. Where the wake lock is missing or refused, the gather screen says "This browser may let the screen sleep."
5. A recipe with no ingredients still has its gather screen, saying so, so `?step=1` is always the first method step.
6. The gather screen has no `step` in the URL. Finish and Exit go to the recipe page with `replace`, so Back afterwards doesn't land in cook mode.
7. The step body moves into `MethodStepBody`, used by the recipe page and cook mode. `StepIngredientChips` takes a `size` and `StepNoteCallout` a `className` for the large type.

**Manual verification:**
1. On a phone, open a planner dish cooked for 4 portions of a 2-serving recipe in cook mode. Tick some ingredients, step through, and leave the phone untouched for longer than its auto-lock time on a step. The screen stays on.
2. Mid-recipe, lock and unlock the phone, then swipe Back and Forward. The step is the same, and the screen still stays on.
3. Repeat step 1 from the home-screen PWA on the household's iPhone. Wake Lock support in installed web apps on iOS has lagged behind Safari, so check it there rather than assume.

**Common gotchas:**
- The wake lock needs a visible page and, in some browsers, a recent user action. Opening cook mode by a tap gives one.
- Step text amounts are never rewritten (FEAT-55). Only the chips and the gather list scale.

**Definition of done:**
- Tests cover: `cookSearchSchema` fallbacks; the step clamp; the wake-lock hook (taken, taken again on becoming visible, released on unmount, a missing or refused API); gather ticks surviving step changes and clearing on reload; Back, Next, Finish and the preview line; the step list; history replacement; scaled chips and the amounts note; the entry points' links and their absence for leftovers and deleted recipes; focus and the announcement; e2e planner → cook mode → Finish; the axe scan in both themes.
- Commit: `feat(recipes): add cook mode`
- Gate check: manual verification steps 1–3.

---

### FEAT-74 — AI meal planning backend: the `MealPlanner` seam and whole-plan Plan Proposals

**Goal:** Given a plan's dates, who's eating at each slot, the Fixed meals and an optional Brief, return a normalised Plan Proposal for the slots that aren't fixed. This first cut proposes one main dish per slot, with no batch cooking. Nothing is written. (DEC-117, DEC-109, DEC-110)

**Estimate:** 2 days. **Depends on:** FEAT-19 (`pickable-recipes`), FEAT-27 (plan creation's date rules), FEAT-60 (the model-feature helpers), FEAT-66 (Health Scores). **Enables:** FEAT-75, FEAT-76, FEAT-77, and FEAT-82's Plan Proposal set.

**Status:** Shipped 2026-10-26.

**Files** (names provisional until kick-off):
- `backend/src/lib/meal-planner/` (new): the `MealPlanner` interface, the `anthropic` adapter and its prompt, the `fake` adapter, and choosing an adapter from config. Laid out like `recipe-scorer/`.
- `backend/src/lib/plan-proposal/` (new):
  - building the planner's request: the library summary, with recency worked out from past plans
  - `normalisePlanProposal`
- `backend/src/trpc/procedures/plan-proposals.ts` (new: `propose`), `backend/src/trpc/router.ts`
- `backend/src/config.ts` (`MEAL_PLAN_ADAPTER`, `MEAL_PLAN_MODEL`, `MEAL_PLAN_EFFORT`), `fly.toml`, `backend/.env.example`, `docs/secrets-checklist.md`
- `backend/src/plugins/rate-limit.ts` (the proposal limit), `backend/src/trpc/context.ts` and `backend/src/server.ts` (the planner and the limit on the context)
- `shared/src/schemas/plan-proposals.ts` (new: the shapes below), `shared/src/schemas/errors.ts`, `shared/src/index.ts`

**Shapes** (code in `shared/src/schemas/plan-proposals.ts`; names provisional):
- **`planProposals.propose` input:**
  - `startDate`, `endDate`
  - `slots`: one entry per (date × occasion) in the range, each `{ date, occasionId, dinerUserIds, guestCount, fixed }`. `fixed` is one of:
    - `null`
    - `{ kind: 'recipe', recipeId }`
    - `{ kind: 'eat_out' }`
    - `{ kind: 'takeaway' }`
    - `{ kind: 'batch', recipeId, portions }` (accepted from FEAT-76)
    - `{ kind: 'empty' }`: sent only on "Another go", for a slot the cook discarded in review (FEAT-75). It stays empty
  - `brief`: plain text or null
  - `note` and `previous`: set only on "Another go" (FEAT-75)
- **Planner request** (what the seam gets):
  - `slots: [{ date, occasion, headcount, fixed }]`
  - `recipes: [{ id, name, tags, kind, baseRecipeId, baseServings, activeMins, totalMins, averageRating, healthScore, healthScoreOutOfDate, ingredientNames, lastPlannedOn, timesPlannedLast4Weeks }]`
  - `brief`, `note`, `previous`
  - Headcounts only: never who the diners are.
- **Planner outcome:** `{ kind: 'candidate', candidate }` or `{ kind: 'refused' }`, with usage `{ model, inputTokens, outputTokens }`. Timeout and provider-unavailable are typed errors, as for the reader and the scorer.
- **Normalised Plan Proposal:**
  - `slots: [{ date, occasionId, slotType, leftoversSource, items: [{ recipeId, prepared, eaten }], reason }]` for the unfixed slots
  - `summary`
  - `dropped`: the number of slots the normaliser emptied
- **Errors:**
  - `MEAL_PLAN_RATE_LIMITED`: `TOO_MANY_REQUESTS`, with the seconds until retry.
  - `MEAL_PLAN_TRY_AGAIN`: a timeout, a provider failure, or a result the normaliser refused entirely.
  - `MEAL_PLAN_NOT_PROPOSED`: every model refused.
  - `MEAL_PLAN_REQUEST_REJECTED`: the provider refused the request outright.
  - `MEAL_PLAN_NO_RECIPES`: there are no pickable recipes, so no model call is made.
  - Plan creation's `PLAN_RANGE_TOO_LONG` and `PLAN_DATE_OVERLAP`, checked before any call.
  - None of them writes.

**Acceptance criteria:**
- `propose` returns a proposal for every slot that isn't fixed, and nothing for fixed slots. It writes nothing
- Every proposed recipe is pickable and in the household (DEC-17, cross-cutting #5). A soft-deleted recipe, or one from outside the household, is dropped by the normaliser
- Each proposed recipe slot has exactly one dish, with `prepared = eaten =` the slot's headcount. FEAT-76 relaxes this to allow extra portions
- A slot with headcount 0 is left empty
- No proposal is eat out, takeaway or leftovers. Batch cooking arrives in FEAT-76
- A slot the normaliser can't use is returned empty and counted in `dropped`. Other slots are unaffected
- Reasons are plain text of at most 120 characters. The summary is plain text of at most 300 characters. Markdown is stripped
- The request carries each pickable recipe's fields as listed above. `lastPlannedOn` and `timesPlannedLast4Weeks` are worked out by rule from non-deleted plans in the household
- Method text, comments, cost, images, nutrition, plant-point counts and diners' identities are never sent
- A range over 14 days, or one overlapping an active or future plan, is refused with plan creation's errors before any model call
- With no pickable recipes, `MEAL_PLAN_NO_RECIPES` is returned and no model call is made
- A refusal from every model gives `MEAL_PLAN_NOT_PROPOSED`. A timeout or provider failure gives `MEAL_PLAN_TRY_AGAIN`
- The sixth proposal in an hour from one user is refused with `MEAL_PLAN_RATE_LIMITED`. Calls refused before the model don't count
- Changing `MEAL_PLAN_ADAPTER` or `MEAL_PLAN_MODEL` changes the planner with no code change, and config refuses `fake` in production
- Each call logs `reqId`, adapter, model, tokens, latency, outcome, and the counts of slots, Fixed meals, library recipes and dropped slots, plus the Brief's length, through the shared usage logger (feature `meal_plan`). It never logs the Brief, the note, reasons, the summary or recipe names

**Implementation notes:**
- Read the library and recency outside any transaction, and call the model outside any transaction. `propose` never writes, so there's no re-read guard as scoring has.
- Recency is one query over slot items in non-deleted plans in the household, grouped by recipe (DEC-17). Dates come from `dateUtils` (DEC-33).
- Reuse the shared helpers in `backend/src/lib/model-features/`: client setup, error sorting, refusal fallback, plain-text stripping, the structured-output schema helper and the usage logger.
- **Structured-output schema size:** a 28-slot proposal schema is larger than scoring's. Check it against the grammar limit that the import schema hit (DEC-109 amended).
- **Prompt caching:** the library part of the request is the same on every rerun in a sitting, so it's a candidate for caching. Measure before relying on it.
- No `new Date()` in domain code. No `console.log`.

**Readings** (2–4 agreed with the user on 2026-10-25; 1 is measured at kick-off):
1. **The time limit.** Time a real 14-day call against the household's library, aiming for a 75-second hard timeout like import's, under Cloudflare's 100-second origin limit (DEC-72). If it can't fit in one request, stop: that's cross-cutting #22's background-work trigger, and DEC-117 gets amended.
2. **Brief and note length.** The Brief is capped at 500 characters and "Another go"'s note at 200.
3. **The recency window.** "The 4 weeks before the plan starts" counts slots dated in the 28 days before `startDate`, from non-deleted plans. Slots on or after the start don't count.
4. **Default effort.** `MEAL_PLAN_EFFORT` defaults to `medium` until FEAT-82 measures it.

**Manual verification:**
1. Call `propose` through the `anthropic` adapter for a 14-day plan with two Fixed meals and a Brief. It finishes within the time limit, fixed slots are untouched, and every recipe is from the library.
2. Repeat with a Brief naming an ingredient to use up. The proposal favours recipes using it, and the summary says how the Brief was read.

**Definition of done:**
- Tests cover:
  - the request builder: fields sent and not sent, recency, household scope
  - each normaliser rule
  - each error and the limit
  - config refusing `fake` in production
  - the usage log's fields
  - one end-to-end call on the `fake` adapter
- A real request through the `anthropic` adapter before the first deploy (cross-cutting #22).
- Commit: `feat(planner): add the meal planner seam and plan proposals`
- Gate check: manual verification steps 1–2.

---

### FEAT-75 — Planning wizard, Plan Review and Apply

**Goal:** From the plans page, a cook opens a wizard. It takes the plan's dates, who's eating at each slot, the Fixed meals and an optional Brief, then shows the Plan Proposal in Plan Review. Every suggestion counts as kept unless the cook swaps or discards it, and the cook can ask for another go. Apply creates the plan with what was kept and opens it in the planner. Nothing exists before Apply. (DEC-117, DEC-110)

**Estimate:** 2–3 days. **Depends on:** FEAT-74, FEAT-21 (the combobox), FEAT-31 (the slot card), FEAT-41 (plant points), FEAT-71 (the day and plan Health Score). **Enables:** FEAT-76, FEAT-77.

**Status:** Shipped 2026-10-27.

**Files** (names provisional until kick-off):
- `frontend/src/routes/_authed/plans/propose.tsx` (new, a thin shell), `frontend/src/routes/-components/plan-wizard-page.tsx` (new)
- `frontend/src/components/plan-wizard/` (new): the dates, who's eating, Fixed meals and Brief steps, and Plan Review
- `frontend/src/routes/-components/plans-page.tsx`: the "Plan with AI" entry
- `backend/src/trpc/procedures/plans.ts`: a create-with-slots mutation for Apply, and a read that checks dates for step 1 (both are kick-off questions)
- A read that works out plant points and the day and plan Health Score over proposed slots, sharing the rule code in `backend/src/lib/plant-points.ts` and FEAT-71's average (a kick-off question)
- `shared/src/schemas/plan-proposals.ts`, `shared/src/schemas/plans.ts`

**Acceptance criteria:**
- The wizard is at `/plans/propose`. Nothing links to it yet: FEAT-76 adds the plans page's entry, so the wizard doesn't go live before batch cooking
- **Step 1, dates:** the range follows plan creation's rules. A range over 14 days, or one overlapping an active or future plan, is refused at this step, with plan creation's messages
- **Step 2, who's eating:**
  - Attendance (household members and guests) starts as every household member and 0 guests at every slot
  - It can be changed at three levels, each overriding the one before: all slots, each occasion, then each slot
  - Each slot shows its headcount. A slot can be set to nobody eating
- **Step 3, Fixed meals:**
  - Any slot can be fixed to a recipe (chosen in the shared combobox), eat out or takeaway
  - Leftovers can't be fixed
- **Step 4, the Brief:** optional plain text, within its length limit
- The cook can move back through the steps without losing what they entered
- **Going back from review keeps the proposal.** Returning to review without changing an input shows it as the cook left it. Continuing after any input changed asks first, then asks for a new proposal
- **Asking for a proposal** shows progress while the call runs. Errors show plainly:
  - the rate limit, with when to retry
  - "try again"
  - "couldn't make a plan"
  - no recipes
- **Plan Review shows:**
  - every slot of the plan, laid out like the planner
  - each proposed slot badged as an AI suggestion, with its reason
  - the week's summary
  - Fixed meals shown as fixed
  - a note when slots were dropped
- **Every suggestion counts as kept** unless the cook changes it. There's no keep action
- **For each proposed slot, the cook can:**
  - swap it for a recipe they pick in the shared combobox
  - discard it, leaving the slot empty
  - restore the suggestion on a swapped or discarded slot, putting back the suggested dish and its reason
- Review offers nothing else for a slot. Changing a slot's type or attendance, or adding sides, is done in the planner after Apply
- **"Another go"** takes an optional note and reruns the whole proposal. Swapped slots are sent as Fixed recipes and discarded slots as fixed empty slots, so both survive. Only slots still as suggested are replaced
- **Figures in review:** plant points per day and plan, and the day and plan Health Score, are worked out by the app's rules over the proposal as it stands, and update after every swap, discard or restore. The model never supplies them
- **Apply** creates the plan in one transaction with:
  - every slot's attendance
  - the Fixed meals, written as their slot types and dishes
  - the kept proposals
  - Discarded slots are empty, keeping their attendance. Then the planner opens on the new plan
- Apply checks the dates and every recipe's pickability again. A conflict since step 1 is refused with plan creation's error, and the review stays open
- Applied meals carry no AI label. Reasons and the summary aren't stored
- **Apply's log:** Apply's input carries optional counts from the review: slots suggested, swapped, discarded and suggested again, and how many times "Another go" was used. The server checks they're non-negative integers and logs them through the shared usage logger (feature `meal-plan`, as FEAT-74 shipped it, with `reqId`). It never stores them, acts on them, or logs recipe names. They let DEC-117's first revisit trigger be seen. *Amended by DEC-119 (FEAT-85): the counts are also stored, as a `model_usage` row, and swaps and discards count only where a meal was suggested*
- Leaving the wizard, or reloading, before Apply creates nothing and loses the proposal. Leaving with a proposal on screen asks first
- The wizard and Plan Review work at phone width in both themes, and pass the axe scan

**Implementation notes:**
- Wizard state and the proposal live in React state (DEC-09). There's no draft table and no browser storage.
- Plan Review renders slots with the slot card (cross-cutting #14), with the AI badge and reason in its existing extension regions. Check those regions fit before adding to the card: changing the slot card's shape is a stop-and-ask.
- Swaps use the shared combobox over pickable recipes (cross-cutting #6). Don't fork a picker.
- The headcount is diners plus guests, as on the planner. Don't introduce a second count.
- Apply goes through `withTransaction` (cross-cutting #4) and writes slots with the same item and attendance rules as `slots.update`. Reuse that code rather than copying it.

**Readings** (agreed with the user on 2026-10-25; 1–3 approved in principle, with names and the split of shared rule code confirmed at kick-off. Stop again only if sharing would need copied code or would change an existing read's output):
1. **Apply's write.** Apply needs a mutation that creates a plan with its slots. A new `plans.createWithSlots`, sharing `create`'s date checks and `slots.update`'s item rules, is a new helper boundary.
2. **Step 1's date check.** A read that runs `create`'s range and overlap check without writing, so a clash shows before steps 2–4.
3. **Figures over unsaved slots.** A read that takes the proposed slots and returns plant points and the day and plan Health Score by the same rules as the saved-plan reads. The rule code is shared, never copied.
4. **"Another go" and the cook's edits.** Swapped slots are sent as Fixed recipes and discarded slots as fixed empty slots, so a rerun keeps both. Only slots still as suggested are proposed again.
5. **The route.** `/plans/propose`, with the step held in React state, not the URL.

**Manual verification:**
1. On a phone, plan a week with the wizard: two people at every dinner, one guest on Saturday, Sunday lunch fixed to a roast recipe, Friday dinner fixed to takeaway, and a Brief. Swap one slot and discard another, check the figures update, and apply. The plan matches what was kept, and attendance is on every slot.
2. Start the wizard, get a proposal, and reload. Nothing was created.

**Definition of done:**
- Tests cover:
  - each step's validation, and moving back
  - attendance defaults, and overrides at each level
  - Fixed meals
  - kept by default, swap, discard and restore
  - going back from review, with and without a changed input
  - "Another go" keeping swapped and discarded slots
  - figures updating from rule code
  - Apply's transaction and its re-checks
  - Apply's log fields
  - nothing created before Apply
  - the AI badge in review and its absence after Apply
  - e2e (visiting `/plans/propose` directly): wizard → review → Apply → planner
  - the axe scan in both themes
- Commit: `feat(planner): add the planning wizard and plan review`
- Gate check: manual verification steps 1–2.

---

### FEAT-76 — Batch cooking in Plan Proposals: Batches, leftovers, and the wizard's entry

**Goal:** Plan Proposals plan batch cooking. A cook can fix a Batch, and the model plans meals that use it up. The model may also propose Batches of its own, and `plan_meal` leftovers slots that eat them. Review shows the planner's usual balance warnings. The plans page gets its "Plan with AI" entry, so the wizard goes live with batch cooking. (DEC-117, DEC-88, DEC-90, DEC-91)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-74, FEAT-75. **Enables:** none specifically.

**Status:** Shipped 2026-10-29.

**Files:**
- `backend/src/lib/plan-proposal/` (the request, the prompt and the normaliser), `backend/src/lib/meal-planner/` (the prompt)
- `shared/src/schemas/plan-proposals.ts` (the `batch` Fixed meal)
- `frontend/src/components/plan-wizard/` (the Batch Fixed meal and the warnings in review)
- `frontend/src/routes/-components/plans-page.tsx`: the "Plan with AI" entry
- `frontend/src/lib/serving-variation-supply.ts`: `deriveBaseBalances` over proposed slots, unchanged if its input fits

**Acceptance criteria:**
- **The entry:** the plans page has a "Plan with AI" entry beside the new-plan action. It's off while offline, as is asking for a proposal
- **A Batch Fixed meal:** step 3 can fix a slot to a Batch, meaning a recipe and the total number of portions to cook (`prepared = portions`). The model plans meals that eat it within the plan and never changes it
  - The people eating at that slot eat the Batch there (`eaten =` headcount). A Batch can't be fixed where nobody eats (amended 2026-11-30, DEC-117)
  - A Batch with fewer portions than its slot's headcount is refused at step 3
- **Proposed Batches:** the model may propose a dish with `prepared > eaten`, whose surplus is eaten at later slots in the plan
- **Leftovers slots:**
  - The model may propose a `plan_meal` leftovers slot: one item with `prepared = 0` and `eaten =` the slot's headcount
  - Its recipe must be prepared at an earlier slot in the plan, or by a batch Fixed meal. The normaliser drops one that isn't
- **Serving variations:** the model may propose a serving variation whose base is cooked earlier in the plan
- **A fixed serving variation:** the request marks its base, and the prompt asks the model to cook a Batch of that base earlier in the plan where it can. If it doesn't, review shows the shortfall, and Apply isn't blocked
- **Headcount-0 slots:** a slot where nobody eats defaults to the Fixed meal eat out, and "Plan it for me" isn't offered there; takeaway can still be chosen. The model never proposes a Batch there (amended 2026-11-30 and 2026-12-13, DEC-117)
- **Item rules:** every proposed item follows DEC-91's rules. Eat out, takeaway and `takeaway` / `other` leftovers are never proposed
- **Warnings in review:** shortfalls and "left in plan" amounts are worked out by `deriveBaseBalances` over the proposal as it stands, show as on the planner, and update after every swap, discard, restore or suggest again. A shortfall never blocks Apply
- **Applying:** Batch Fixed meals, proposed Batches and leftovers slots are written as the planner writes them. The shopping list for the applied plan provisions every `prepared` portion

**Implementation notes:**
- The model proposes quantities. The app checks them by rule (DEC-110 rule 3), and the normaliser checks structure only. A Batch that isn't used up shows as "left in plan" rather than being refused.
- "Earlier in the plan" follows the consumption walk's order: date, then occasion (DEC-88).
- Freezer surplus is out of scope until the storage feature (DEC-117).

**Readings:**
1. **Is a Batch Fixed meal also eaten that day?** Settled with the user on 2026-10-25: yes, by rule, not by the model. People eating at the slot eat the Batch there, and `portions` is the total cooked (see the acceptance criteria).
2. **Variation shortfalls.** A proposed serving variation with no base cooked earlier is kept with its shortfall warning, not dropped, matching the planner's soft warning.

**Manual verification:**
1. Fix a Batch of keema, 6 portions, on Sunday dinner for a week with two eating. The two eat it on Sunday, the proposal eats the other 4 later in the week, and review shows nothing short and nothing left. Discard one of those later slots. Review shows "2 left in plan".

**Definition of done:**
- Tests cover:
  - the entry, and its offline state
  - the Batch Fixed meal: eaten at its slot, and refused below the headcount or at headcount 0
  - a fixed variation's base marked in the request
  - each normaliser rule for proposed Batches, leftovers and variations, and headcount-0 slots left empty
  - balances over a proposal, and their updates after edits
  - Apply writing each kind
  - the applied plan's shopping list
- Commit: `feat(planner): plan batch cooking in plan proposals`
- Gate check: manual verification step 1.

---

### FEAT-77 — Suggest again for one slot in Plan Review

**Goal:** In Plan Review, a cook can ask for a different suggestion for one slot and keep the rest of the proposal. (DEC-117)

**Estimate:** 0.5–1 day. **Depends on:** FEAT-74, FEAT-75. **Enables:** none specifically.

**Status:** Shipped 2026-10-29.

**Files:**
- `backend/src/lib/meal-planner/` (`proposeSlot` on the interface and both adapters), `backend/src/lib/plan-proposal/` (its request and normaliser)
- `backend/src/trpc/procedures/plan-proposals.ts` (`proposeSlot`), `backend/src/plugins/rate-limit.ts` (its own limit)
- `shared/src/schemas/plan-proposals.ts`
- `frontend/src/components/plan-wizard/` ("Suggest again" on a proposed slot)

**Shapes:** `planProposals.proposeSlot` takes:
- the wizard's inputs
- the proposal as it stands, sent as context for balance and variety
- the slot to replace
- the recipes already suggested for that slot, to avoid

It returns that slot's items and a new reason, normalised by FEAT-74's and FEAT-76's rules. It reuses FEAT-74's errors, with its own rate-limit code.

**Acceptance criteria:**
- Every slot in Plan Review that isn't fixed has "Suggest again", whether it's as suggested, swapped or discarded. It replaces only that slot, with a new reason and the AI badge, and the slot counts as suggested again
- "Restore suggestion" (FEAT-75) then puts back the latest suggestion for that slot
- The new suggestion never repeats a recipe already suggested for that slot in this review, unless the library has nothing else that fits
- Other slots are unchanged. Any knock-on shortfall or "left in plan" amount shows as a warning
- The 31st single-slot suggestion in an hour from one user is refused with its own rate-limit error. It doesn't count against the 5 whole-plan proposals, and they don't count against it
- "Suggest again" is off while offline and while another call for the same review is running
- The call writes nothing, and logs metadata only, as FEAT-74 does

**Manual verification:**
1. In a review, ask for a new suggestion three times on one slot. Each is different, the rest of the week is unchanged, and the figures update.

**Definition of done:**
- Tests cover:
  - the request (the current proposal and the recipes to avoid)
  - normalising one slot
  - suggesting again on a swapped and on a discarded slot
  - repeats avoided
  - the separate limit
  - offline and in-flight states
- Commit: `feat(planner): suggest again for one slot in plan review`
- Gate check: manual verification step 1.

---

### FEAT-78 — Storage: Stock items and the Storage screen

**Goal:** The household records what it already holds, in the Freezer, the Fridge or the Pantry, and can correct that record in seconds. A Stock item is an amount of one ingredient, in that ingredient's unit, or portions of one recipe, with the date it went in. Fridge items carry a Use-by. Reservations are introduced here, along with settling them on read, so the later storage features share one mechanism. Nothing yet creates a Reservation. (DEC-118, DEC-18, DEC-17, DEC-21, DEC-33, DEC-36, cross-cutting #23)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-21 (the searchable combobox), FEAT-68 (ingredient edits). **Enables:** FEAT-79, FEAT-80, FEAT-81.

**Status:** Shipped 2026-11-15.

**Files:**
- `backend/src/db/schema/storage.ts` (new) and a migration: the `storage_location` enum (`freezer`, `fridge`, `pantry`), `stock_items` and `stock_reservations`. This is a schema change, approved in principle by DEC-118. Kick-off confirms names and constraints
- `backend/src/lib/stock-settlement.ts` (new): `settleReservations`, cross-cutting #23
- `backend/src/trpc/procedures/storage.ts` (new): `storage.list`, `storage.create`, `storage.update`, `storage.delete`
- `shared/src/schemas/storage.ts` (new)
- `frontend/src/routes/_authed/storage.tsx` (thin shell) and `frontend/src/routes/-components/storage-page.tsx`
- `frontend/src/components/storage/` (new): the location tabs, the grouped rows, the add and edit sheet
- `frontend/src/routes/-components/authed-layout.tsx`: Storage takes Ingredients' place in the phone tab bar

**Shapes:**
- `stock_items`: `household_id`, `location`, `ingredient_id` or `recipe_id` (exactly one, by CHECK), `quantity` (> 0, in the ingredient's unit, or portions for a recipe), `added_on` (a date), `use_by` (a date, NULL unless `location = 'fridge'`, by CHECK), `source_slot_item_id` (NULL here, set by FEAT-79), `created_at`, `updated_at` via `$onUpdate` (DEC-16).
- `stock_reservations`: `household_id`, `stock_item_id`, `plan_id`, what reserved it (a slot item, or a plan's shopping line for one ingredient), `amount` (> 0), `needed_on` (a date). A Stock item's available amount is its quantity minus its Reservations.

**Acceptance criteria:**
- **The screen:** `/storage` has a tab for each Storage location. On phones, Storage replaces Ingredients in the four-tab bar. Ingredients is linked from the Storage screen and from Settings. On desktop, both stay in the top nav
- **Rows:** each row shows the name, the amount with its unit ("500 g", "2 portions") and the age as elapsed time ("added 6 weeks ago", "frozen 6 weeks ago" in the Freezer)
  - **Freezer and Pantry** rows combine every Stock item of the same ingredient or recipe into one row, showing the total and the oldest date. Opening the row shows each item
  - **Fridge** rows are never combined. Each shows its Use-by ("use by Thu"), sorted soonest first, and one past its Use-by is marked "past use-by"
  - Within a location, ingredients and dishes are grouped separately. A dish row shows whether it's a base
  - Reserved amounts show on the row ("2 portions, 1 reserved")
- **Adding:** a Stock item is an existing ingredient or recipe, picked with the searchable combobox, which can create an ingredient inline. No free-text items. The amount uses the ingredient's unit, shown beside the input, or portions for a recipe. `added_on` defaults to today
  - A Staple ingredient can't be added. The picker says it's a Staple and points to its state (FEAT-80). This criterion becomes live with FEAT-80's Staple flag
- **Fridge Use-by:** defaults to `added_on` plus the ingredient's average shelf life, or plus 3 days for a recipe. The cook can edit it. An ingredient with no average shelf life has no default, and Use-by may be left blank. A blank one sorts last
- **Editing in seconds:** changing an amount takes at most two taps from the Storage screen (a stepper on the row). Location, date and Use-by are edited in the item's sheet. Moving an item to the Fridge sets a fresh default Use-by from today. Moving it out clears Use-by
- **Lowering below what's reserved:** lowering an amount below what's reserved, or deleting an item that has Reservations, asks first and then releases the Reservations it no longer covers
- **Zero means gone:** an amount brought to zero by an edit deletes the item
- **Soft-deleted recipes:** a Stock item whose recipe is soft-deleted stays, shown "(deleted)" without a link (DEC-21)
- **Settling on read:** `storage.list` settles the household's due Reservations first (cross-cutting #23). Settling lowers each Stock item by the Reservations whose `needed_on` is before today (Europe/London, via `dateUtils`), deletes those Reservations, and deletes any item that reaches zero, all in one `withTransaction`. Two reads at once never settle the same Reservation twice
- Every query is household-scoped (DEC-17). Two cooks editing one item is last write wins (DEC-36)

**Implementation notes:**
- Settling's correctness rests on deleting a Reservation and lowering its Stock item in one statement (`WITH settled AS (DELETE … RETURNING …) UPDATE …`), so a concurrent read finds nothing left to settle. Most reads settle nothing, so this is one indexed check by household and `needed_on`.
- An item's amount is stored, not derived from its Reservations, so deleting a past plan never brings settled food back (DEC-118).
- Units: one unit per ingredient (DEC-18). "5 cod fillets" is entered as about 500 g. There's no conversion.
- Ages and Use-by come from `dateUtils`. No `new Date()` in domain code.
- Plain text only (DEC-49). Stock items carry no free text.

**Readings (for kick-off):**
1. **Desktop nav.** Storage is added to the desktop top nav beside Ingredients, not in place of it.
2. **Ingredients link in Settings.** A plain link row, not a new section.
3. **Recipe stock picker.** Uses `pickable-recipes` when adding (a soft-deleted recipe can't be newly added). It's a stop-and-ask surface, so kick-off confirms this reading.

**Manual verification:**
1. Add 500 g of cod and 2 portions of beef stew base to the Freezer, then 300 g of cod to the Freezer a week later (by editing its date). The Freezer shows one cod row, 800 g, aged from the older date. Add 200 g of chicken thighs to the Fridge. Its Use-by defaults from chicken's shelf life. Lower the stew to 1 portion with the stepper.

**Definition of done:**
- Tests cover:
  - the CHECKs: exactly one of ingredient or recipe, a positive amount, Use-by only in the Fridge
  - household scoping on every procedure
  - Use-by defaults, including moving into and out of the Fridge
  - Freezer and Pantry combining, and Fridge ordering
  - lowering below a Reservation, and deleting at zero
  - settling: due Reservations only, today's left alone, idempotent, two concurrent settles count once (Testcontainers)
  - the tab bar at phone width, and axe scans of the Storage screen and its sheet in both themes
- Commit: `feat(storage): add stock items and the storage screen`
- Gate check: manual verification step 1.

---

### FEAT-79 — Freezing from the plan

**Goal:** A cook sends portions of a cooked dish to the Freezer, or keeps them in the Fridge, from the plan: when planning (cook 8, eat 2, freeze 2, leaving 4 as leftovers) or at any time afterwards, including after the day has passed. Each one creates Stock items that then stand on their own. (DEC-118, DEC-88, DEC-90, DEC-91)

**Estimate:** 1 day. **Depends on:** FEAT-78. **Enables:** none specifically.

**Status:** Shipped 2026-11-15.

**Files:**
- `backend/src/db/schema/meal-plans.ts` and a migration: `meal_plan_slot_items.frozen` and `meal_plan_slot_items.chilled`, both `smallint NOT NULL DEFAULT 0` and `>= 0`, with a CHECK that `frozen + chilled = 0 OR eaten + frozen + chilled <= prepared`. A schema change approved in principle by DEC-118, extended to `chilled` at kick-off
- `backend/src/lib/slot-writes.ts`: slot item ids stay stable across a slot edit (matched by recipe) and a relocate (items move by `slot_id`)
- `backend/src/lib/slot-storing.ts` (new), `backend/src/lib/slot-items.ts`, `backend/src/trpc/procedures/slots.ts` (setting the counts in `slots.update`, and `slots.store`), `backend/src/trpc/procedures/plans.ts` (a duplicate starts at zero)
- `shared/src/schemas/slots.ts`, `shared/src/schemas/plans.ts`
- `frontend/src/lib/serving-variation-supply.ts`: `deriveBaseBalances` takes `frozen` and `chilled` out of the pool
- `frontend/src/components/planner/slot-editor-sheet.tsx` (a Freeze count beside Prepare and Eat), `slot-cell.tsx` (a "Store…" action on a dish), `store-dialog.tsx` (new)

**Acceptance criteria:**
- **At plan time:** the slot editor's Dishes table has a Freeze count beside Prepare and Eat. Leftovers are `prepared − eaten − frozen − chilled`. Eat plus Freeze plus Fridge can't exceed Prepare, using the same capping as Eat can't exceed Prepare. A Fridge count above zero shows in the table, read-only
- **At any time:** a dish with spare portions (`prepared − eaten − frozen − chilled > 0`), or with any stored, offers "Store…" on its slot card. This works on any day, including a day that has passed. The dialog sets the Freezer and Fridge counts, up or down
- **What storing creates:** raising `frozen` by N creates one Freezer Stock item of N portions of that recipe. Raising `chilled` by N creates one Fridge Stock item, with the default cooked-food Use-by. Both have `added_on` set to today and `source_slot_item_id` set, in the same `withTransaction`
- **Undoing:** lowering a count by N removes up to N portions from Stock items in that location linked to that slot item, newest first, but only portions still held and not reserved. If fewer are left, the count stops at what can be undone, and the cook is told why
- **Stable links:** editing a slot (its chef, diners, comment or dishes) or moving it keeps each remaining dish's slot item, so its stored portions stay linked. Removing a dish leaves its Stock items, unlinked
- **Standing on its own:** editing, moving or deleting a stored Stock item never changes the plan. The plan's counts stay as a record
- **Balances:** storing portions a later Leftovers slot was counting on shows the usual shortfall warning (DEC-88). It never blocks the store
- **Shopping:** the shopping list is unchanged by storing, because it provisions `prepared` portions
- Plant points and the Health Score count eaten portions only, so storing doesn't change them
- A duplicated plan starts with both counts at zero

**Implementation notes:**
- The migration backfills both counts to 0. The CHECK exempts rows with nothing stored, because `plan_meal` leftovers rows and recipe slots eating food cooked earlier have `prepared = 0`.
- Storing is a slot-item write, so it routes through the slot write path, inside `withTransaction`. Undoing settles Reservations first (cross-cutting #23).

**Readings (agreed at kick-off):**
1. **Fridge as well as Freezer.** Yes, as a second count, `chilled`. Fridge portions are set from the "Store…" dialog only.
2. **Variations.** Storing a Variation's portions stores that Variation's recipe, not its base.
3. **"Store…" adds or removes.** The dialog opens at the dish's current counts. Raising one defaults to the plan's remaining portions of that recipe, capped at the dish's spare portions.
4. **A limited undo** saves what it could and reports the shortfall. It isn't an error.

**Manual verification:**
1. Plan a dish with Prepare 8 and Eat 2, and set Freeze 2. The slot shows 4 left in plan, and the Freezer has 2 portions frozen today. The next day, on the same slot, store 2 more in the Freezer: "left in plan" drops to 2 and the Freezer row shows 4. Lower Freeze to 3: the Freezer shows 3. Keep 1 in the Fridge: the Fridge shows 1 portion, use by three days from today.

**Definition of done:**
- Tests cover:
  - the CHECK and the backfill
  - Stock items created and removed with each count, in one transaction
  - undo stopping at reserved or already-used portions
  - slot item ids surviving a slot edit and a relocate
  - Stock-item edits leaving the plan unchanged
  - `deriveBaseBalances` with both counts, and the shortfall they can cause
  - the shopping list unchanged
  - "Store…" on a past day
  - axe scans of the Dishes table and the Store dialog in both themes
- Commit: `feat(storage): freeze portions from the plan`
- Gate check: manual verification step 1.

---

### FEAT-80 — Shopping against storage, and Staples

**Goal:** When a cook shops for a plan, the list shows what's already held and lets them use it rather than buy it again. Staples, the basics the household always keeps, each in one Storage location, are tracked as in stock, running low or out, and come onto the list when they need buying. (DEC-118, DEC-18, DEC-31, DEC-36, DEC-37)

**Estimate:** 2 days. **Depends on:** FEAT-78. **Enables:** none specifically.

**Status:** Shipped 2026-11-15.

**Files:**
- `backend/src/db/schema/ingredients.ts` and a migration: `ingredients.staple_state`, a nullable enum (`in_stock`, `running_low`, `out`), where NULL means not a Staple. `ingredients.staple_location`, a nullable `storage_location`, with a CHECK that it and `staple_state` are both set or both NULL. `meal_plans.storage_glance_dismissed_at`, a nullable timestamp. On the shopping check row, the Staple state a tick replaced, so unticking can restore it. Schema changes approved in principle by DEC-118, extended to `staple_location` at kick-off
- `backend/src/lib/shopping-aggregation.ts`, `backend/src/trpc/procedures/shopping.ts` (holdings per line, Reservations from lines, Staple lines, settling first), `backend/src/trpc/procedures/ingredients.ts` (Staple state)
- `shared/src/schemas/shopping.ts`, `shared/src/schemas/ingredients.ts`
- `frontend/src/components/shopping/` (the holdings chip and the use / buy / part-use sheet, the Staples groups, the glance banner)
- `frontend/src/components/storage/` (each location's Staples section), `frontend/src/components/ingredient-form.tsx` (the Staple location)

**Acceptance criteria:**
- **Holdings on a line:** a line whose ingredient has available Stock items shows a chip with the location and amount ("In freezer: 500 g"). Tapping it opens:
  - **Use from storage:** reserves the line's amount, or all that's available if less
  - **Buy anyway:** no Reservation
  - **Use some, buy the rest:** reserves an amount the cook enters
  - The line then shows what's left to buy (needed minus reserved). A fully covered line shows as "From storage" and needs no tick
- **Which items it draws from:** by default, Fridge items with the soonest Use-by first, then the oldest Freezer and Pantry items. The cook can change this in the sheet. One line can reserve from several items
- **When it leaves storage:** a line's Reservation has `needed_on` set to the date of the first slot in the plan that uses the ingredient, and it settles after that day passes (cross-cutting #23)
- **Releasing:** if the plan stops needing the ingredient, or needs less than is reserved, the excess Reservation is released when the list is next read. A recipe edit that changes the needed amount otherwise leaves the Reservation at the amount the cook chose
- **Ticks move no stock:** ticking or unticking a line never creates, changes or settles a Reservation. Bought food is never added to storage
- **Staples:**
  - A Staple is kept in one Storage location. An ingredient is marked as a Staple from a location's Staples section on the Storage screen, by picking it, which puts it in that location, or from its edit form, by choosing a location. Marking an ingredient that has Stock items asks first and deletes them, in every location
  - Each location's tab on the Storage screen has a Staples section listing that location's Staples, each with a one-tap, three-way state: in stock, running low, out
  - Every Staple that's running low or out appears on every current and future plan's list, under "Staples to restock", whether the plan needs it or not
  - A Staple the plan needs while it's in stock is listed under a collapsed "Staples you have", not as a line to buy
  - Ticking a running-low or out Staple sets it to in stock. Unticking puts back the state it replaced. This is the one exception to ticks having no side effects
  - A DEC-31 quantity reset never changes a Staple's state
- **The glance:** a plan's list opens with a "Check your Staples and storage" banner, linking to the Storage screen, until it's dismissed for that plan
- **Settling first:** the list settles due Reservations before it aggregates
- **Offline:** ticks still queue offline (DEC-36), and a Staple's restock happens when the queued tick drains. Reserving from storage needs a connection and is off while offline

**Implementation notes:**
- The aggregation stays a pure sum per ingredient (DEC-18). Holdings and Reservations are a second step after the sum, never folded into it.
- A Staple's state is household-wide. It's not per plan, so two plans' lists show the same Staple lines.
- Shelf-life warnings (DEC-37) apply to what's left to buy. A line fully covered from storage shows no shelf-life warning.
- Amended at Storage Review scoping (2026-12-10): FEAT-84 adds bought food to storage when a cook confirms it. Ticks still move no stock (DEC-118).
- Amended at inline Staples scoping (2026-12-10): FEAT-83 moves Staple lines into their categories and removes the "Staples to restock" and "Staples you have" groups (DEC-118).

**Readings (agreed at kick-off):**
1. **"Every current and future plan."** Staple lines appear on any plan whose end date hasn't passed. A past plan's list shows none.
2. **Several lines, one item.** Two plans can't both reserve more than an item holds. The second sees only what's available.
3. **A Staple's location.** Each Staple has exactly one Storage location. The same ingredient can't be a Staple in two locations. Staple lines on the list show their location. Changing the location keeps the state, and a new Staple starts in stock.
4. **A tick records what's left to buy.** On an ordinary line, the DEC-31 quantity is the amount left to buy, so reserving more after ticking resets the tick.
5. **A ticked Staple stays on its plan.** Ticking stores the state it replaced on that plan's check row, which keeps the line, ticked, under "Staples to restock" on that plan. Other plans drop it. Unticking restores the stored state, even over a later change (DEC-36). Amended 2026-12-23: a later change to running low or out, however it's made, unticks the Staple on every plan and forgets the stored state, so it shows as needing to be bought (DEC-118). A later change to in stock leaves the tick alone.
6. **DEC-31 and Staples.** A restock line the plan doesn't need has no quantity, so the reset never touches it. On one the plan needs, a reset unticks the line, leaves the Staple in stock and forgets the replaced state.
7. **One line per Staple.** A running-low or out Staple the plan needs is listed once, under "Staples to restock", with the plan's amount.
8. **Staples hold no stock.** Adding a Stock item of a Staple is refused. Marking a held ingredient as a Staple returns an error with the counts, and the client sends again to confirm the deletion.
9. **One reservation write.** The sheet's choices replace the line's Reservations as a whole: all needed, none, an amount in the default order, or explicit amounts per item. The default order is worked out, never stored.
10. **`needed_on` follows the plan.** Each read sets it to the current first slot needing the ingredient. If that date has passed, the Reservation settles on the next read.
11. **Releasing excess** comes off the last-drawn item first. If the plan stops needing the ingredient, all its line Reservations are released.
12. **The chip** shows one entry per location with ingredient stock available to the line: quantity minus other Reservations. Recipe portions don't net against ingredient lines.
13. **Smaller points.** A fully covered line has no checkbox. The glance banner shows on every plan's list until dismissed. Unmarking a Staple clears its state and location.

**Manual verification:**
1. Hold 500 g of cod in the Freezer. Plan a dish needing 400 g. The cod line shows "In freezer: 500 g". Use from storage: the line shows "From storage" and the Freezer row shows "500 g, 400 g reserved". The day after that dish, open Storage: 100 g of cod is left.
2. On the Pantry tab, mark olive oil as a Staple and set it to running low. It appears under "Staples to restock" on this plan's list, marked Pantry. Tick it: the Pantry tab shows it as in stock. Untick it: it's running low again.

**Definition of done:**
- Tests cover:
  - holdings per line, and each of the three choices
  - the default draw order, and reserving across several items
  - `needed_on` from the first slot that needs the ingredient, and settling
  - release when the plan needs less
  - ticks moving no stock
  - each Staple rule: the groups, restock on tick, restore on untick, no change on a DEC-31 reset, the offline drain
  - marking a held ingredient as a Staple
  - a Staple's location: set with its state, listed only on its location's tab
  - the glance banner dismissed per plan
  - axe scans of the chip's sheet, the Staples groups and the Staples section in both themes
- Commit: `feat(storage): shop against storage and restock staples`
- Gate check: manual verification steps 1 and 2.

---

### FEAT-81 — Eating from storage: Leftovers from Storage, and storage in Plan Proposals

**Goal:** Food in storage becomes meals in the plan. A slot can eat a dish from storage as Leftovers, or cook a Variation on a frozen base so only the Variation's extra ingredients go on the list. The Plan Proposal sees what's held and can plan these meals too. (DEC-118, DEC-117, DEC-25, DEC-88, DEC-110, cross-cutting #22)

**Estimate:** 1.5–2 days. **Depends on:** FEAT-78, FEAT-76. **Enables:** FEAT-82's storage input.

**Status:** Shipped 2026-11-15.

**Files:**
- A migration: `leftovers_source` gains `storage`. A schema change approved in principle by DEC-118. `meal_plan_slot_items.from_storage` added at kick-off (reading 3)
- `backend/src/lib/slot-writes.ts`, `backend/src/trpc/procedures/slots.ts`, `backend/src/trpc/procedures/plans.ts` (Reservations from slots, release on change, settling on planner reads, the delete warning's count)
- `frontend/src/lib/serving-variation-supply.ts`: reserved storage portions join the pool at their slot
- `frontend/src/components/planner/slot-editor-sheet.tsx` (Storage in the leftovers picker, "Use frozen base" on a Variation), `slot-cell.tsx`, `frontend/src/lib/slot-display.ts`
- `backend/src/lib/plan-proposal/` and `backend/src/lib/meal-planner/` (the request, the prompt, the normaliser), `shared/src/schemas/plan-proposals.ts`, `frontend/src/components/plan-wizard/`

**Acceptance criteria:**
- **Leftovers from Storage:** the leftovers "Which meal?" picker lists available dish Stock items, marked with a snowflake, their location and age. Picking one makes the slot a Leftovers slot with source `storage`, reserving the slot's eaten portions (`needed_on` = the slot's date)
  - A Stock item whose recipe is soft-deleted is still offered, shown "(deleted)"
  - A Fridge item past its Use-by is offered, marked "past use-by"
- **A frozen base for a Variation:** a slot cooking a Variation whose base is held offers "Use frozen base". Choosing it reserves the Variation's `prepared` base portions, and those portions join the base pool at that slot in `deriveBaseBalances`. So no shortfall shows, and only the Variation's own ingredients go on the shopping list. It's never automatic
- **Releasing:** changing the slot's type or dish, lowering its portions, or moving it releases or moves its Reservation. A moved slot's `needed_on` follows it
- **When it leaves storage:** once the slot's day has passed, its Reservations settle on the next planner, storage or shopping read (cross-cutting #23)
- **Deleting a plan:** if the plan has Reservations not yet settled, the confirmation says "This releases N reserved Stock items". Deleting releases them. Settled food stays used, and Stock items frozen from the plan stay in storage
- **Plan Proposals:**
  - The request carries the household's available Stock items: name, ingredient or dish, whether a dish is a base, location, available amount and Fridge Use-by. Fridge items past their Use-by and fully reserved items are left out
  - The prompt tells the model to use Fridge items in order of soonest Use-by. It gives no age preference for Freezer or Pantry items
  - The model may propose a Leftovers-from-Storage slot eating a held dish, or a Variation on a held base. The normaliser drops either if what it needs isn't available, counting what earlier slots in the proposal already took
  - Apply writes these slots and their Reservations in its one `withTransaction`
  - Review marks storage slots with the storage mark. Swap, discard and suggest again work as for other slots
  - The model never nets ingredients against the shopping list, and never plans food into the freezer ("Freezer surplus" stays excluded)
- **Data flow:** the stock list is new data sent to Anthropic, named in DEC-118. Logs gain only the number of Stock items sent (metadata only, cross-cutting #22)

**Implementation notes:**
- A Leftovers-from-Storage slot has one eat item for the Stock item's recipe with `prepared = 0`, as `plan_meal` leftovers do, so the shopping list leaves it out without a new rule.
- Kick-off confirms how a Reservation links to its slot item, so a slot's edits and drags (`slots.relocate`) carry their Reservations.

**Readings (agreed at kick-off, 2026-11-15):**
1. **Drag across days.** Dragging a storage slot to an earlier day moves `needed_on` with it. A drag settles first, so a slot whose day has passed moves with nothing reserved, and nothing re-reserves.
2. **Plan Proposal ingredient stock.** Ingredient Stock items are sent so the model can plan around Fridge food, but the proposal never reserves them. Netting stays on the shopping list.
3. **A lasting record: `meal_plan_slot_items.from_storage`** (smallint, default 0, CHECK `>= 0`; migration `0031_eat_from_storage`). The portions a dish takes from storage: the eaten portions on a Leftovers from Storage slot, or a Variation's prepared portions with "Use frozen base". Reservations settle and disappear, so without it a past storage slot would show a false shortfall. Approved at kick-off, beyond DEC-118's schema.
4. **The balance:** before a slot's day has passed, only what's actually reserved joins the pool (so not enough held shows as a shortfall). After it, the `from_storage` record counts.
5. **The picker** lists dish Stock items as the Storage screen groups them (Freezer and Pantry combined per dish, Fridge items one by one). Picking one reserves from those items only, in draw order. Saving again without a new pick draws from any held items of the dish.
6. **Not enough held:** the slot reserves what's there, and the shortfall shows ("not enough held in storage"). The same rule applies at Apply if stock changed after the proposal.
7. **"Use frozen base"** draws from the Freezer and Fridge, never the Pantry, and skips past-Use-by Fridge items. It reads "Use base from storage" when some of the held base is in the Fridge.
8. **The storage mark** shows on Freezer and Fridge food, never the Pantry's. On the slot card it's the Storage nav's fridge icon (changed from a snowflake, 2026-12-13, so Fridge food doesn't read as frozen); so is the editor's "Use frozen base" checkbox. The editor's pickers keep a ❄ text character, since a native `<select>` can't show an icon. The "Store…" action on a dish uses a different icon, so the action and the mark don't look alike.
9. **Stock deleted from the Storage screen** releases the slot's Reservation. The slot stays a storage slot, and the shortfall shows.
10. **Proposals name recipes, not Stock items:** a `storage` dish kind, and `useHeldBase` on a cooked Variation. The normaliser and Apply draw by rule. A held soft-deleted recipe can be proposed as a storage dish.
11. **Plan delete wording:** "This releases N reserved Stock items."
12. **Duplicating a plan** copies a storage dish's `from_storage` and reserves what's held now. A dish whose recipe is no longer a Variation is copied as cooked from scratch.
13. **Past slots** (added after review): once a slot's day has passed, the editor offers nothing new from storage, and hides "Use frozen base". A saved storage dish stays selectable.
14. **Index** (added after review): `stock_reservations_slot_item_id_idx`, migration `0032_slot_reservations_index`.

**Manual verification:**
1. With 2 portions of lasagne in the Freezer, set Thursday dinner (headcount 2) to Leftovers and pick the lasagne. The Freezer shows "2 portions, 2 reserved". The day after Thursday, the Freezer has no lasagne.
2. With 2 portions of beef stew base in the Freezer, plan a stew Variation for 2 on Tuesday and choose "Use frozen base". No shortfall shows, and the list has only the Variation's own ingredients.
3. Run the planning wizard with chicken thighs in the Fridge (Use-by tomorrow) and a frozen lasagne. The proposal uses the chicken early in the plan, and may use the lasagne.

**Definition of done:**
- Tests cover:
  - the picker's storage entries, including soft-deleted and past-use-by items
  - Reservations created, moved and released by slot edits and drags
  - "Use frozen base" in `deriveBaseBalances` and on the shopping list
  - plan deletion: its warning, released Reservations, settled food staying used
  - the proposal request's stock list and what it leaves out
  - each normaliser rule for storage slots, including two slots wanting the same item
  - Apply writing Reservations
  - the fake planner gaining a storage case
  - axe scans of the picker and the storage slot card in both themes
- Commit: `feat(storage): eat from storage in the planner and plan proposals`
- Gate check: manual verification steps 1 and 2.

---

### FEAT-82 — Model feature evals: the eval runner and the Plan Proposal eval set

**Goal:** Measure a model feature on real inputs before a model, effort or prompt change ships. One runner takes a feature and an adapter and runs that feature's inputs through its real seam. AI meal planning brings the first set, which checks that a Plan Proposal is usable, varied and true to the Brief. Its run settles the planning model (Opus 5.6 or Sonnet 5.6) and effort. FEAT-86 adds the Health Score set and FEAT-87 the Recipe Import set. (DEC-104, DEC-109, DEC-117, DEC-118, cross-cutting #22)

**Estimate:** 1–1.5 days, plus the user's time gathering inputs. **Depends on:** FEAT-74, FEAT-81. **Enables:** FEAT-86, FEAT-87; tuning `MEAL_PLAN_MODEL` and `MEAL_PLAN_EFFORT`.

**Status:** Not built.

**Files:**
- `backend/evals/` (new): the runner and the Plan Proposal inputs. How the inputs are exported is decided at kick-off
- `.gitignore` (the inputs folder)
- `backend/package.json` (an `eval` script: a new script name, so a stop-and-ask)
- `docs/session-notes.md` (the run's results)

**Acceptance criteria:**
- One command runs every input of a named feature through a named adapter, with an optional model and effort, without starting the app or writing to the database
- For each input it reports latency, input and output tokens, the model that answered, the outcome, and whether the result passed the feature's normaliser (`normalisePlanProposal` here), plus totals
- Another feature is added by giving the runner its inputs, its seam, its normaliser and its extra report lines. The runner's own code doesn't change
- For Plan Proposal inputs, it also reports, per input:
  - slots dropped by the normaliser, with storage slots counted separately
  - recipes repeated from the 4 weeks before the plan
  - whether a fixed batch was used up
  - whether Fridge items were used in Use-by order
  - the Brief beside the summary, so the user can judge whether it was read correctly
- A Plan Proposal run compares Opus 5.6 and Sonnet 5.6 at two effort levels each, with times against the 75-second limit, recorded in the session notes. `MEAL_PLAN_MODEL` and `MEAL_PLAN_EFFORT` are set from it

**Implementation notes:**
- After `HEALTH_SCORE_SINCE` moves, the planner is told that a score from an older scorer is out of date because the recipe changed (`plan-proposal/request.ts`, `meal-planner/anthropic-prompt.ts`), which isn't true. Correct it where the eval set can measure the change.
- Real provider calls cost money: every run is the user's decision, and the runner never runs in CI.
- Proposals go to the terminal or a gitignored file, never to Axiom or Sentry. No `console.log`: write through Pino or `process.stdout.write`.
- Plan Proposal inputs (DEC-117, DEC-118): seven, each a whole-plan request exported from real wizard inputs:
  - a plain week with no Brief
  - a Brief naming ingredients to use up
  - a week with many Fixed meals
  - a batch-cooking week with a fixed batch
  - a 14-day plan
  - a misleading Brief
  - a week with Fridge stock near its Use-by and a frozen dish
- A Plan Proposal input also carries what `normalisePlanProposal` checks against (the pickable recipes, their bases and the held dishes), so the runner never needs the database. These exports are the household's own data and this repo is public, so they stay in a gitignored folder.
- The 14-day input is the first timing against the household's own library (FEAT-74, reading 1). If it can't finish within 75 seconds, stop: that's cross-cutting #22's background-work trigger, and DEC-117 gets amended.
- The Plan Proposal set covers `propose` only. "Suggest again" (`proposeSlot`, FEAT-77) uses the same model and effort but isn't measured.
- The evals were renumbered as features were scoped ahead of them: FEAT-64, then FEAT-66, FEAT-72, FEAT-78, and FEAT-82 since 2026-11-15.
- Amended 2026-12-23:
  - Split in three. This feature held all three sets, but each waits on something different from the user. The Health Score set is now FEAT-86 and the Recipe Import set FEAT-87.
  - Every set compares Opus 5.6 and Sonnet 5.6, which replace the 5.5 models named at scoping. The user decided against an Opus 5.5 baseline run.

**Manual verification:**
1. Run the Plan Proposal set through the `anthropic` adapter. The 14-day plan finishes within the time limit, and the report shows each input's dropped slots, repeats and Brief beside its summary.

**Common gotchas:**
- Effort levels mean different amounts of thinking on different models, so compare each model across its own levels.
- A classifier refusal can be answered by a fallback model. Check the model that answered in the report.

**Definition of done:**
- Tests cover: the runner's arguments and its Plan Proposal report, on the `fake` adapter.
- Eval set: run on the agreed inputs, with the comparison recorded in the session notes, and `MEAL_PLAN_MODEL` / `MEAL_PLAN_EFFORT` set from it.
- Commit: `feat(evals): add the eval runner and the plan proposal eval set`
- Gate check: manual verification step 1.

---

### FEAT-83 — Staples inline on the shopping list

**Goal:** A cook sees everything a plan's shopping needs in one place. A Staple sits in its category with the other lines, carrying a chip that says where it's kept and its state, and is ticked or left like any line. The two separate Staples groups go. (DEC-118, amended; DEC-31, DEC-36, DEC-55)

**Estimate:** 1 day. **Depends on:** FEAT-80. **Enables:** none specifically.

**Status:** Shipped 2026-12-10.

**Files:**
- `backend/src/trpc/procedures/shopping.ts` (Staple lines join their categories instead of `groupStaples`'s two groups), `backend/src/lib/staples.ts`
- `shared/src/schemas/shopping.ts` (a list line can be a Staple line; `staplesToRestock` and `staplesYouHave` go)
- `frontend/src/components/shopping/` (`list-line.tsx` gains the Staple chip; `staples-groups.tsx` is deleted)
- `frontend/src/routes/-components/shopping-list-page.tsx` and its test, print CSS
- `e2e/specs/shopping-against-storage.spec.ts`, `e2e/specs/a11y.spec.ts`
- No schema change: the check row already stores the Staple state a tick replaced (FEAT-80)

**Acceptance criteria:**
- **Inline when the plan needs it:** a Staple the plan needs is a line in its ingredient's category, with the amount needed and a tickbox, in the category's usual order
- **Inline when low or out:** a running-low or out Staple the plan doesn't need is a line in its ingredient's category on every current list, with no amount
- **The chip:** every Staple line shows its location and state, such as "In pantry: in stock" or "In pantry: running low". The app never compares the amount needed with the state
- **Telling states apart:** in stock is muted, running low is amber and out is red. The words always name the state, so colour is never the only signal (DEC-55)
- **Ticking:** ticking a running-low or out Staple sets it to in stock, and unticking puts back the state it replaced. Ticking an in-stock Staple changes nothing in storage. Nothing is taken out of storage
- **What a tick did:** while a line that restocked its Staple is ticked, the chip stays and shows the change, such as "In pantry: running low → in stock". There's no toast
- **DEC-31:** when the plan's amount changes, a ticked Staple line comes unticked like any other line. A Staple the tick restocked stays in stock
- **Printing:** each Staple line prints its location and state as plain text
- **No groups:** "Staples to restock" and "Staples you have" are gone
- **Matching:** a Staple matches a line only by ingredient, never by a similar name. Two ingredients for one food (such as "Eggs" and "Eggs (Large)") show as two lines until they're merged
- **Running out again:** anything that leaves a Staple running low or out unticks it on every plan's list (amended 2026-12-23, DEC-118)
- **Offline:** Staple ticks still queue offline, and the restock happens when the queued tick drains (DEC-36)

**Implementation notes:**
- FEAT-80's readings still hold except where this changes them. Reading 5 (a ticked Staple stays on its plan) now keeps the line, ticked, in its category. Reading 6 (DEC-31 and Staples) is unchanged. Reading 7 (one line per Staple) now means one line in its category.
- A Staple is never a Stock item, so a Staple line never has the holdings chip or a Reservation, and never shows "From storage".
- The theme has no amber token. Pick one at kick-off that passes AA in both themes.
- An ingredient with no category puts its Staple line where any uncategorised line goes.
- "(optional)" and the "From N meals" list work as on any line the plan needs.

**Manual verification:**
1. Mark tinned tomatoes as a Pantry Staple, in stock, and plan a dish needing 400 g. The list shows "Tinned tomatoes · 400 g" in its category with a muted "In pantry: in stock" chip, and no Staples group. Tick it: storage doesn't change.
2. Set olive oil to running low, with no dish needing it. It shows in its category with no amount and an amber chip. Tick it: the chip reads "In pantry: running low → in stock" and the Pantry tab shows it in stock. Untick it: it's running low again.
3. Print the list: both Staple lines show their location and state.

**Definition of done:**
- Tests cover:
  - a needed Staple in its category with its amount, for each state
  - an unneeded running-low or out Staple in its category with no amount, and none for an in-stock one
  - restock on tick, restore on untick, no change when ticking an in-stock Staple
  - the chip's "from → to" while ticked
  - a DEC-31 reset on a needed Staple line, leaving the Staple in stock
  - a ticked unneeded Staple staying on its plan only
  - the offline drain
  - axe scans of the list with each chip state, in both themes
- Commit: `feat(shopping): show staples inline in their categories`
- Gate check: manual verification steps 1–3.

---

### FEAT-84 — Storage Review: adding bought food to storage

**Goal:** A cook marks bought items on the shopping list while shopping, then, once the food is home, adds them to storage in one Storage Review. Each item gets the amount really bought, not the recipe's amount. (DEC-118, amended; DEC-18, DEC-31, DEC-36)

**Estimate:** 2 days. **Depends on:** FEAT-80, FEAT-83. **Enables:** none specifically.

**Status:** Shipped 2026-12-10.

**Files:**
- `backend/src/db/schema/shopping-list.ts` and a migration: each check row saves whether it's marked, whether it's been added to storage, and how much storage food it has used. Approved in principle; kick-off confirms the columns
- `backend/src/lib/stock-settlement.ts`, `backend/src/lib/shopping-storage.ts`, `backend/src/trpc/procedures/shopping.ts` (the settled-line fix, marking, confirming, skipping). The `settleReservations` change is approved
- `shared/src/schemas/shopping.ts`
- `frontend/src/components/shopping/` (the chip, the Storage Review), `frontend/src/routes/-components/shopping-list-page.tsx`
- `frontend/src/lib/offline-queue.ts`, `frontend/src/hooks/use-optimistic-check-toggle.ts` (marks queue with ticks)
- `e2e/specs/shopping-against-storage.spec.ts`, `e2e/specs/a11y.spec.ts`

**Acceptance criteria:**

*Settled lines (the bug fix, first, in its own commit):*
- Once a line's Reservation settles, the line still counts that food as covered. A fully covered line stays "From storage", and a partly covered one still shows only the rest to buy
- Settling never unticks a line

*On the list:*
- **The chip:** a ticked line shows an "Add to storage" chip under its name. One tap marks it and another unmarks it. Unticked lines look as they do today
- **Staples have no chip:** a Staple's tick still restocks it (FEAT-83)
- **Unticking** a line, by hand or by a DEC-31 reset, removes its chip and its mark
- **No stock moves** when a non-Staple line is ticked, unticked, marked or unmarked
- **Saved:** marks are saved with ticks, shared by the household, and queue offline (DEC-36)
- **Readable:** the chip isn't struck through or faded, and passes AA in both themes (DEC-55)
- **The button:** "Storage review" is always on a plan's list, with a count when items are marked ("Storage review (3)"). It's off while offline

*In the Storage Review:*
- It lists only that plan's lines that are both marked and ticked
- **Each item** offers Amount or Staple, starting on Amount, and a Storage location
  - **Amount** starts blank, in the ingredient's unit, and is never filled with the plan's amount
  - **Location** starts on the one place the ingredient is held. If it's held nowhere, or in several places, it starts blank and is required
  - **Date added** starts as today and can be changed. A Fridge item has its usual Use-by default
  - **Staple** makes the ingredient a Staple in that location, with a state starting as in stock and no amount. If the ingredient has Stock items, the existing warning comes first
- **Confirm** saves that item straight away
  - An Amount adds a Stock item of the same ingredient. Freezer and Pantry amounts show as one row, and Fridge items stay separate (DEC-118)
  - It reserves what the plan still needs, up to the amount added. The rest is free
- **Skip** clears the item's mark and changes nothing in storage
- Items neither confirmed nor skipped stay marked
- **Extras:** the cook can add an ingredient that isn't marked, picking one or creating it. An extra that's already a Staple only gets a state. Extras aren't added to the list
  - An extra that's on this plan's list counts as that line: confirming ticks it and reserves what the plan needs

*After confirming:*
- **Covered:** the line stays ticked, with "Added to storage" in place of the chip. The label can't be tapped. Unticking keeps it, so the line doesn't look unbought, and re-ticking doesn't bring the chip back
- **Bought too little:** the line unticks and shows what's left to buy. Ticking it brings the chip back. The same happens if the plan later needs more, or the Stock item is deleted while still reserved
- **Once only:** the same shopping can't be confirmed twice, even by two people at once. The second sees that it's already been added

**Implementation notes:**
- **The bug:** `getForPlan` works out what's left to buy from live Reservations only. Settling deletes them, so a covered line goes back to "to buy" the day after its first meal. Found by reading the code, not yet reproduced: start with a failing test.
- The settled amount has to reach every place that compares what's needed with what's reserved: the list, the amount a tick records, `reconcileLineReservations` and `replaceLineReservations`.
- Confirming lowers what's left to buy, which DEC-31 would read as a change and untick the line. Confirming has to record the new amount on the tick, in the same transaction.
- Today a fully covered line has no checkbox (FEAT-80 reading 13). One added by a Storage Review keeps its ticked checkbox.
- Settling is unchanged otherwise: a line's whole Reservation leaves storage after the first day the plan uses the ingredient. Reviewing later than that takes the plan's amount off straight away, food for later meals included.
- Storage writes keep their lock order (`docs/gotchas.md`).
- Cooked dishes are still added from the Storage screen.

**Out of scope:** receipt or barcode scanning, a prompt on each tick, and any change to how Staples and Stock items are modelled.

**Manual verification:**
1. Plan a dish needing 400 g of mince on a later day. Tick mince and tap "Add to storage": storage doesn't change. Reload: it's still ticked and marked. Open "Storage review (1)", choose Fridge, enter 500 g and confirm. The line stays ticked with "Added to storage", and the Fridge shows 500 g, 400 g reserved.
2. Tick and mark a new spice. In the review, choose Staple and Pantry, then confirm. The Pantry tab lists it as a Staple, in stock.
3. In the review, add tinned soup as an extra. It's in the Pantry, and not on the list.
4. Mark an item the plan needs 500 g of, and confirm 300 g. The line unticks and shows 200 g to buy.

**Definition of done:**
- Tests cover:
  - a covered and a partly covered line after settling, and a tick surviving it
  - marking, unmarking, and the mark lost on an untick and on a DEC-31 reset
  - no stock moving on a tick or mark
  - no chip on an unticked line or a Staple line
  - the offline drain of a mark
  - the review listing only marked and ticked lines, and the amount starting blank
  - confirming an amount: the Stock item, the Reservation, the line staying ticked
  - confirming too little, and deleting the Stock item afterwards
  - confirming as a Staple, with and without Stock items held
  - skip, and leaving an item undecided
  - an extra on the list, and one not on it
  - two confirmations at once adding one Stock item
  - axe scans of the chip and the Storage Review in both themes
- Commits: `fix(shopping): keep lines covered once their reserved stock is used`, then `feat(shopping): add bought food to storage in a review`
- Gate check: manual verification steps 1–4.

---

### FEAT-85 — Usage data for the model features, kept in one table

**Goal:** Answer, for any month, four questions about the model features: what they cost, how many imports were saved or discarded, what cooks had to correct in Import Review, and how much of a Plan Proposal was kept. Today the answers are only in logs that Axiom deletes after 30 days, and some are never recorded. (DEC-119; DEC-75, DEC-104, DEC-108, DEC-117, cross-cutting #22)

**Estimate:** about half of FEAT-84, which was scoped and built in one day (2026-12-10). **Depends on:** nothing unbuilt. **Enables:** FEAT-87, whose import inputs can be chosen from what cooks really correct.

**Status:** Shipped 2026-12-24.

**Files:**
- `backend/src/db/schema/model-usage.ts` (new), `backend/src/db/schema/index.ts` and a migration: the `model_usage` table. Kick-off confirms the columns
- `backend/src/lib/model-features/usage-log.ts`: the one helper that logs a line also saves its row
- `backend/src/lib/model-features/prices.ts` (new): the price table and the cost estimate
- `backend/src/lib/recipe-import/review-changes.ts` (new): compares a proposal with what the cook saved
- `backend/src/trpc/procedures/recipe-imports.ts`, `health-scores.ts`, `plan-proposals.ts` and `plans.ts`: wait for the helper, and record imports saved and discarded
- `shared/src/schemas/recipe-imports.ts`, `frontend/src/lib/recipe-import-create-input.ts`: "Create recipe" also sends each ingredient row's and step's key
- `OPERATIONS.md` (the queries), `docs/plan.md` §Data Model, and cross-cutting #22's logging rule

**The table, `model_usage`:**

| Column | Holds |
|---|---|
| `id` | Identity primary key |
| `household_id` | FK to `households`, `ON DELETE RESTRICT` (DEC-17) |
| `kind` | Enum: `call` (a model was asked, or an import stopped before it could be) or `event` (something a cook did) |
| `feature` | `recipe-import`, `health-score` or `meal-plan`, as logged today. Text, so a new feature needs no migration |
| `outcome` | What it came to. For a call, the outcome logged today (`draft`, `scored`, `IMPORT_TRY_AGAIN`). For an event: `created`, `discarded` or `applied` |
| `adapter`, `model` | For a call, as logged today. For an import event, the reader that wrote the proposal. Empty for `applied` |
| `input_tokens`, `output_tokens` | Empty when no reply came back |
| `estimated_usd` | `numeric(10,6)`. Empty without tokens, or for a model with no listed price |
| `latency_ms` | Calls only |
| `request_id` | The log line's `reqId` (DEC-77). Not unique, because one request can make several calls |
| `details` | `jsonb`: what else the log line carries today, less `providerMessage` |
| `created_at` | `timestamptz`, default now |

CHECKs: the two token counts come together and are never negative; a cost needs tokens; a call has an adapter, a model and a latency; an event has no tokens, cost or latency.

**Acceptance criteria:**

*Every model call:*
- Each line `logModelUsage` writes today also saves one row, failures included. The line keeps every field it has today
- The row has an estimated cost in US dollars, worked out from its tokens when it's saved. A later price change never alters an old row
- A model missing from the price table saves its row with no cost, and logs a warning that names the model
- When the model that answered isn't the one asked for, `details` names the one asked for

*Imports:*
- A call that makes a draft records the draft's id, so a saved or discarded import can be matched to the call that read it
- "Create recipe" saves one `created` row, with the recipe's id, the draft's id, the input kind and the corrections below
- Discarding an import saves one `discarded` row, with the draft's id and the input kind
- Both are logged too, as applying a plan is today
- Each import gets one such row at most: a second "Create recipe" or discard for the same import saves nothing

*What the cook corrected, on the `created` row:*
- **Recipe fields,** as two lists of names: `fieldsChanged` (the reader gave a value and the cook changed or cleared it) and `fieldsFilled` (the reader left it empty). The source counts as a field. Cost and image are left out, because a reader never fills them (DEC-106)
- **Ingredient rows,** as counts: proposed, added, removed, and changed, with changed split into ingredient, quantity, prep and optional. A row changed in two ways counts once in the total and once in each split
- **New ingredients,** as a count of those saved with a different name, category, unit, plant mark or shelf life from the one proposed
- **Steps,** as counts: proposed, added, removed, and changed (text, safety note, tip or prep-ahead)
- **Tags,** as counts: added and removed
- An import saved without touching anything records no corrections at all
- Names and counts only. No value, recipe text or ingredient name is saved

*Plan Proposals:*
- Applying a Plan Proposal saves one `applied` row with the slot count and the review counts it logs today

*Never in the way:*
- If a row can't be saved, the import, score or plan carries on exactly as it would have. The failure is logged and reaches Sentry, so a gap doesn't go unnoticed for months
- No row names or links to a user, so account deletion doesn't change (cross-cutting #15)

*Reading it:*
- `OPERATIONS.md` has a read-only query for each question:
  - calls and cost per month and feature, with how many calls have no cost
  - imports per month: read, saved, discarded, still open (the draft still exists) and not known (read before this FEAT, so with no draft id)
  - the fields corrected most often, and the share of ingredient rows changed, added and removed
  - the share of suggested meals kept, swapped and discarded in Plan Review

*Older records:*
- The records exported from Axiom on 2026-12-20, and a second export covering that day up to the table's first row, are loaded once, with their original times and an estimated cost. Their count and token totals match the exports

**Implementation notes:**
- **Deadline:** records from 2026-12-20 onwards start to leave Axiom around 2027-01-19. Deploy and take the second export before then. If this slips, export again first.
- **Rows match by key, not by order or name.** The proposal's ingredient rows and steps carry keys, and the editor keeps them, but `buildCreateRecipeFromImportInput` drops them today. A row with a key the proposal doesn't have was added by the cook.
- **The keys are optional in the schema.** An installed PWA on an old bundle won't send them. Its `created` row leaves the ingredient-row and step counts out rather than guessing.
- **Comparing without false corrections:**
  - Compare quantities and nutrition as numbers, because the editor trims trailing zeros.
  - Compare text trimmed, and treat empty text as missing.
  - Leave out `nutritionIsEstimated`, which the app works out, and step ingredient links, which follow the ingredient rows.
  - Reordering isn't a correction.
- **The proposal comes from the draft row that "Create recipe" deletes,** which it already reads for Originals. The server still reads nothing the editor owns (DEC-108). If the proposal can't be read, the row is saved without corrections.
- **Save events after the transaction commits,** as Apply logs its counts today. Inside it, a failed row would undo the cook's recipe.
- **Save calls before the procedure returns or throws,** and outside any transaction. `logUsage` in each procedure becomes async, so every call to it needs an `await`, the ones just before a `throw` included.
- **Prices** are Anthropic's dollar prices per million tokens, with the date they were read. List the configured models and the ones its refusal fallback could answer with: Opus 5.5, Opus 5, Opus 4.8, Sonnet 5.5 and Sonnet 5. List Opus 5.6 ($4 in, $20 out) and Sonnet 5.6 ($2 in, $10 out) too, both read 2026-12-23, because FEAT-82, FEAT-86 and FEAT-87 may switch to either. At kick-off, check which models their refusal fallbacks answer with, and list those. Nothing uses prompt caching today, so there are no cache prices. A feature that turns caching on adds them, and the token columns to match.
- **Where the cost reads low:**
  - A call cut off by the time limit or a closed connection reports no tokens, so it has no cost, though it may still be charged for.
  - When a model declines and another answers, the tokens reported are the second model's only. The first attempt is sometimes charged for too.
  - The Anthropic console has the real bill.
- **Loading the older records** is a one-off SQL file made from the exports, kept outside this repo because it's household data. The user runs it, as with any production write. It runs in one transaction and takes only records older than the table's first live row, so nothing is counted twice.
- The `fake` adapter saves rows in dev and e2e too, with no cost. Config refuses it in production.

**Out of scope:** a usage screen in the app, spending limits or alerts (the console's monthly cap stays, DEC-104), prompt caching, model calls made by FEAT-82's eval runner, which doesn't touch the database, and tying a Plan Proposal to the plan it became.

**Manual verification:**
1. Import a pasted recipe. In Import Review, change its name, change one quantity and remove one ingredient row, then create it. The table has a `draft` call and a `created` event with the same draft id. The event lists `name` in `fieldsChanged`, one quantity changed and one row removed.
2. Import the same text and create it without touching anything. Its `created` event shows no corrections.
3. Import it once more and discard it. There's one `discarded` event.
4. After the deploy, import one real recipe. Its call has a cost, and the amount is close to what the Anthropic console shows for it.
5. After the older records are loaded, run the four queries. November and December both appear, and the counts match the exports.

**Definition of done:**
- Tests cover:
  - a row for a successful call, a refused one, a timed-out one and one stopped before the model was asked
  - the cost of a listed model, no cost for an unlisted one, and no cost without tokens
  - an untouched import recording no corrections, for pasted text and for a link
  - each kind of correction, and a row changed in two ways
  - a proposed ingredient swapped for an existing one
  - a "Create recipe" without keys
  - two "Create recipe" calls at once saving one row, and a discard of an import already gone saving none
  - an applied plan's row
  - an import, a score and a plan each succeeding when the row can't be saved
  - no recipe text, link path or file name in any saved row
- The tests that check today's log lines pass unchanged.
- Commit: `feat(observability): keep model usage and import corrections in a table`
- Gate check: manual verification steps 1–5.

---

### FEAT-86 — Health Score eval set

**Goal:** Check that each recipe's Health Score holds steady across runs and that scores fall in the expected order. The run settles the scoring model and effort. (DEC-112, DEC-109, cross-cutting #22)

**Estimate:** 0.5 day, plus the user's time choosing recipes. **Depends on:** FEAT-66, FEAT-82 (the runner). **Enables:** tuning `HEALTH_SCORE_MODEL` and `HEALTH_SCORE_EFFORT`; FEAT-67, whose bulk scoring should use the chosen model.

**Status:** Not built.

**Files:**
- `backend/evals/`: the Health Score inputs, their expected order, and their report. Whether inputs are committed is decided at kick-off
- `fly.toml` (the model, effort and `HEALTH_SCORE_SINCE`, if they change)
- `docs/session-notes.md` (the run's results)

**Acceptance criteria:**
- FEAT-82's runner runs Health Score inputs, and reports whether each result passed `normaliseHealthScore` alongside its usual figures
- It scores each recipe a set number of times (three by default) and reports each recipe's scores, their spread, and whether the agreed order holds
- A run compares Opus 5.6 at `low` with Sonnet 5.6 at two effort levels, recorded in the session notes. `HEALTH_SCORE_MODEL` and `HEALTH_SCORE_EFFORT` are set from it, and `HEALTH_SCORE_SINCE` moves if the model changes

**Implementation notes:**
- FEAT-82's rules on cost, CI and where output goes apply here.
- Health Score inputs: about ten household recipes chosen to spread across the scale: a salad, a lentil soup, a lasagne, a fry-up, a dessert, a base and one of its serving variations, one with no nutrition, and one with estimated nutrition.
- Write the expected order down with the inputs before the first run (the salad above the fry-up, for example). The run checks it.
- An input is the scorer's request, exported from the database, so the runner never needs the app or the database.
- Scoring shipped with a manual three-recipe consistency check (FEAT-66, manual step 2). Compare that check's numbers with this run's.
- Split from FEAT-82 on 2026-12-23. Its scope didn't change.

**Manual verification:**
1. Run the Health Score set through the `anthropic` adapter. Each recipe is scored three times, and the report shows each recipe's spread.

**Definition of done:**
- Tests cover: the Health Score report, including the spread and a broken order, on the `fake` adapter.
- Eval set: run on the agreed inputs, with the comparison recorded in the session notes, and `HEALTH_SCORE_MODEL` / `HEALTH_SCORE_EFFORT` set from it.
- Commit: `feat(evals): add the health score eval set`
- Gate check: manual verification step 1.

---

### FEAT-87 — Recipe Import eval set

**Goal:** Measure Recipe Import on real inputs supplied by the user. The run settles the import model (Opus 5.6 or Sonnet 5.6) and its effort level, and FEAT-65's page cap. (DEC-104, DEC-109, DEC-111, cross-cutting #22)

**Estimate:** 0.5 day, plus the user's time gathering inputs. **Depends on:** FEAT-60, FEAT-65, FEAT-82 (the runner). Best after a few weeks of FEAT-85, which records what cooks really correct. **Enables:** tuning `RECIPE_IMPORT_MODEL` and `RECIPE_IMPORT_EFFORT`, and FEAT-65's page cap.

**Status:** Not built.

**Files:**
- `backend/evals/`: the Recipe Import inputs and their report. Where the household lists come from, and whether inputs are committed, are decided at kick-off
- `fly.toml` (the model and effort, if they change)
- `docs/session-notes.md` (the run's results)

**Acceptance criteria:**
- FEAT-82's runner runs Recipe Import inputs, and reports whether each proposal passed `normaliseProposal` alongside its usual figures
- A run over the agreed inputs compares Opus 5.6 and Sonnet 5.6 at two effort levels each, with times against the 75-second limit and the corrections each proposal would need, recorded in the session notes. `RECIPE_IMPORT_MODEL` and `RECIPE_IMPORT_EFFORT` are set from it

**Implementation notes:**
- FEAT-82's rules on cost, CI and where output goes apply here.
- About ten inputs, chosen to cover what imports will meet: a clean typed recipe, one buried in a blog story, US cup measures, no servings stated, several recipes in one text, a shopping list, and anything the household's own recipes make likely.
- The inputs also cover Documents: a typed PDF, a scanned PDF, an 8-page PDF timed against the 75-second limit to set FEAT-65's page cap, and a saved web page (DEC-111).
- Inputs that copy a publication's text may not belong in the repo; if not, keep them in a gitignored folder with one committed sample.
- Split from FEAT-82 on 2026-12-23. Its scope didn't change.

**Manual verification:**
1. Run the runner on a pasted recipe through the `anthropic` adapter. It finishes within the time limit, and the proposal shows "2 tbsp olive oil" as millilitres with its original line.
2. Run it on a shopping list. It reports not a recipe.

**Definition of done:**
- Tests cover: the Recipe Import report, including a result that isn't a recipe, on the `fake` adapter.
- Eval set: run on the agreed inputs, with the comparison recorded in the session notes, and `RECIPE_IMPORT_MODEL` / `RECIPE_IMPORT_EFFORT` set from it.
- Commit: `feat(evals): add the recipe import eval set`
- Gate check: manual verification steps 1–2.

---

## Cross-feature concerns and reuse-from-day-one

The 53 features above are sequenced for incremental delivery, but several concerns thread through many of them. Each item below is something where a *decision or pattern made in an early feature locks in costs or affordances for later ones*. Surfacing them now prevents the small inconsistencies that compound over a project of this size.

### 1. `req.id` propagation chain

**Threads through:** FEAT-03 (Pino HTTP req-id generation), FEAT-44 (Axiom transport carrying req.id), FEAT-45 (Sentry tag attaching req.id), FEAT-53 (e2e probably should expose req.id for debugging failed runs).

The value of req.id is *cross-referenceability*: an alert in Sentry should link to the matching Axiom entry should link to the response a user reported. That only works if the field name is identical across all three sinks and the value is preserved without re-generation along the way. **Decide the field name (`reqId`) at FEAT-03 and don't drift later.** Add a small assertion in a test: pick a request, capture its `reqId`, find it in both Axiom and (if errored) Sentry.

### 2. Zod schemas in `/shared`

**Threads through:** FEAT-01 (workspace structure), FEAT-04 (frontend imports), every procedure and every form thereafter.

The promise of "one schema, validated on both sides" only holds if `/shared/src/schemas/*` is the canonical home and both sides import from there. The temptation is to inline a quick schema in a procedure file — resist. **Set the convention in FEAT-17 (the first procedure) and hold it.** Every later feature inherits.

**Version:** Zod 4 (pinned in DEC-07). Prefer the top-level format helpers (`z.url()`, `z.email()`, `z.uuid()`) — the `z.string().url()` / `.email()` methods are deprecated and will be removed in the next major. Don't reach for `z.ZodIssueCode.custom` — it's gone; use the string literal `'custom'` in `ctx.addIssue` or collapse single-issue `superRefine` to `.refine` with an explicit `path`. `@hookform/resolvers` is on `^5` (v4-compatible).

### 3. `CURRENT_HOUSEHOLD_ID` scoping discipline

**Threads through:** FEAT-09 (constant introduced), FEAT-17 onward (every domain query).

There is no scope-threading machinery; the constant is the discipline. The risk is that a single query slips through without `WHERE household_id = ?` and the code passes review because there are no other households to fail against. **Add a lint rule or a code review checklist item: "Every Drizzle query touching a household-scoped table must reference `CURRENT_HOUSEHOLD_ID`."** Re-evaluate when multi-tenancy actually arrives.

### 4. `withTransaction` helper as the only sanctioned multi-write boundary

**Threads through:** FEAT-09 (helper introduced), FEAT-20 (recipe save), FEAT-23 (serving variation), FEAT-27 (slot generation), FEAT-28 (range edits), FEAT-29 (duplication), FEAT-35 (account deletion), FEAT-38 (lazy-create + reset).

The plan calls out the transaction surfaces explicitly. Making `withTransaction` the *only* place multi-statement work happens — i.e. no ad-hoc `db.transaction(...)` calls scattered through procedures — concentrates the risk and makes audits trivial. **Test it has a clear stack-trace on failure**, since transaction-rollback errors are notoriously opaque.

### 5. The "pickable recipes" helper

**Threads through:** FEAT-19 (helper introduced), FEAT-23 (extended for `is_base`), FEAT-26 (related-recipes picker), FEAT-31 (recipe-bank), FEAT-32 (base picker).

There are multiple subtly-different "what recipes can I pick right now?" questions: any non-deleted recipe, only bases, only non-deleted-and-not-serving-variation-of-deleted-base, etc. **Build it as one parameterised query helper in FEAT-19 rather than re-derived per feature.** When the rules change (e.g. "also exclude recipes the household has explicitly archived"), one site changes.

### 6. The searchable combobox primitive

**Threads through:** FEAT-21 (ingredient picker in editor), FEAT-23 (base + pair pickers in editor), FEAT-26 (related-recipes picker), FEAT-31 (slot editor recipe picker), FEAT-32 (base picker in slot editor).

Five consumers, one mental model: a debounced typeahead over a search query, parameterised by data source. **Build the primitive in FEAT-21 generic enough to consume in FEAT-23 without forking it.** The cost is one extra hour up front; the saving is consistent behaviour across the app.

### 7. Optimistic-update pattern

**Threads through:** FEAT-31 (first usage), FEAT-32 (base cooking), FEAT-39 (check toggles), FEAT-43 (offline queue).

TanStack Query's `onMutate`/`onError`/`onSettled` pattern is the right tool. Five features touching it means five chances to drift. **Encapsulate the pattern in a small hook (`useOptimisticSlotUpdate`, generalised) in FEAT-31** so the rollback logic lives in one place. The offline queue (FEAT-43) is a strict superset — it adds a persistence layer — so structuring FEAT-31's hook with an injectable mutation function makes FEAT-43 a small extension rather than a rewrite.

### 8. The `dateUtils` module

**Threads through:** FEAT-27 (introduced for overlap + status filter), FEAT-37 (shelf-life), FEAT-34 (list view filter), FEAT-41 (per-day plant points).

The plan calls out "Europe/London time, centralised so multi-timezone is a localised change." Every "today"-relative computation must read from the module. **Forbid `new Date()` in domain code** (in review or via lint) and import from `dateUtils` instead.

### 9. The recipe DTO and the shopping-list DTO

**Threads through (recipe):** FEAT-19 (defined), FEAT-21 (editor), FEAT-23 (serving-variation fields), FEAT-31 (planner sidebar), FEAT-26 (related), FEAT-36 (aggregation traverses base).

**Threads through (shopping):** FEAT-36 (defined), FEAT-37 (shelf-life adds to it), FEAT-39 (UI consumes), FEAT-43 (offline cache shape mirrors it).

Both DTOs are consumed by many features and changed by few. **Define them with explicit Zod schemas in `/shared` in FEAT-19 and FEAT-36 respectively** — adding fields is a small migration; renaming or restructuring is invasive. The `contributingSlots` shape inside the shopping DTO is particularly worth getting right because both the UI and the shelf-life logic depend on its details.

### 10. Plant-points calculation as a building block

**Threads through:** FEAT-19 (recipe-level), FEAT-41 (day + plan level with traversal).

The recipe-level computation in FEAT-19 is reused by FEAT-41, but the traversal logic (serving-variation meals + base-cook union + dedup) is *new* in FEAT-41. **Keep the recipe-level helper pure and small** so the day/plan logic composes it without surprises. Resist optimising prematurely; the SQL approach (UNION + DISTINCT) is cleaner than client-side joining.

### 11. Domain error codes via `TRPCError.cause`

**Threads through:** FEAT-17 (`INGREDIENT_IN_USE` — first), then any procedure that needs a structured client response — FEAT-28 (destructive shrink), FEAT-26 (duplicate related), FEAT-30 (slot misuse).

The pattern: standard tRPC error code on `code`, domain code on `cause`. The frontend's error link maps both into UI states. **Establish the cause shape (`{ code: string, ...metadata }`) in FEAT-17** and add to the error link a single mapper to a typed UI error.

### 12. Pair-symmetry transaction pattern — **REMOVED (DEC-87)**

> Removed with `paired_recipe_id` (DEC-87). There is no longer a symmetric
> self-relation on `recipes`. The only symmetric recipe relation left is
> `related_recipes`, which is DB-enforced (DEC-27), not application-maintained.
> The number is kept so later cross-cutting concerns don't renumber.

### 13. Lazy-create-on-read pattern for `shopping_list_items`

**Threads through:** FEAT-12 (table), FEAT-38 (lazy-create logic).

The plan's reasoning ("most plans never reach the shopping stage") makes lazy creation the right shape — but the read becomes a read-and-maybe-write. **The `getForPlan` procedure (FEAT-36 + FEAT-38) must run inside a transaction** because the read-write boundary crosses both the aggregation and the lazy-create. Don't optimise into separate read/write paths; one transaction keeps consistency.

### 14. Slot card rendering shape

**Threads through:** FEAT-31 (recipe-only slot card), FEAT-32 (base-cook two-line card). _(FEAT-33's pair-switch button was removed — DEC-87.)_

These features touch the same component. **Build the slot card in FEAT-31 with explicit slots for future content** (e.g. a `secondaryLine` and an `actionButtons` array) so FEAT-32 adds to it without rewriting.

### 15. Account deletion needs all the tables

**Threads through:** FEAT-11, FEAT-12, FEAT-22, FEAT-35.

The seven-step tombstoning sequence references every user-FK'd table. **FEAT-35 must wait until all those tables exist** (placing it at the end of Phase 4 is intentional). If a future feature adds a new user-FK'd table, the deletion sequence must be extended at the same time. Add a check (test or code review) that lists user-FK'd tables and compares to the sequence.

### 16. PWA scope vs. tRPC URL shape

**Threads through:** FEAT-04 (tRPC URLs settled), FEAT-42 (network-first match patterns), FEAT-43 (offline queue match patterns).

`@trpc/react-query` produces URLs like `/api/trpc/<procedure>?batch=1&input=...`. The Workbox runtime caching pattern (FEAT-42) must match on the procedure name segment, not the query string. **Avoid changing the tRPC URL shape later** (e.g. by reconfiguring `httpBatchLink` to `httpLink`) without revisiting the cache rules.

### 17. Better Auth migration path

**Threads through:** FEAT-10 (schema follows Better Auth), FEAT-14 (integration), every authenticated procedure.

The plan acknowledges Better Auth's risk as a young library with a migration plan to Lucia / roll-your-own. **Keep the boundary small.** Better Auth owns its tables; everything else references `user_id` directly. If migration becomes necessary, the change is bounded to the auth router and the session-reading code.

### 18. Cold-start ↔ pg-pool ↔ machine size

**Threads through:** FEAT-08, FEAT-09, FEAT-52.

Three measurement decisions that interact: machine size determines memory headroom, which constrains pool size, which contributes to cold-start time (more connections = longer first-request latency). **Re-measure cold-start (FEAT-52) after the pool is in use** (post-FEAT-09), not just after FEAT-05's empty deploy. The 3-second budget may bind at one of these surfaces unexpectedly.

### 19. The "soft-delete visible in history, hidden from new selection" rule

**Threads through:** FEAT-11 (`is_deleted` column), FEAT-19 (read procedures), FEAT-23 (base picker filter), FEAT-26 (related list), FEAT-30 (new-slot assignment rejected, edit-in-place allowed), FEAT-31 (recipe-bank filter).

The rule is consistent across all these features but easy to forget. **Codify it in the pickable-recipes helper (concern #5)** and document it once. The seven contexts above are the test surface; if a future feature adds another picker, it consumes the helper.

### 20. ESM-only is a system-wide constraint

**Threads through:** FEAT-01 onward.

Every dependency added must support ESM. Encountering a CJS-only package three months in is an expensive day. **Verify ESM support at the moment a dependency is proposed**, before pinning it. Particularly watch out for older auth/email/observability libraries — they're often CJS holdouts.

### 21. Health-score staleness

**Threads through:** FEAT-57 (the helper and the four current write paths), FEAT-66 (the scoring write), FEAT-68 (ingredient renames and unit changes), and any future write that changes a recipe's ingredients, method text, servings, nutrition or base link.

A stored health score (DEC-101) is only trustworthy if it's marked stale when its recipe changes. **Every such write to a recipe calls `markHealthScoreStale` from `backend/src/lib/health-score-staleness.ts` inside its transaction**, comparing old and new first wherever the client re-sends unchanged data. A missed path leaves an out-of-date score looking current. An ingredient edit counts too: renaming a household ingredient or changing its unit calls `markHealthScoresStaleForIngredient` from the same file, which marks every recipe using it. It runs before the transaction locks the ingredient row, because a recipe save locks a score and then its ingredients. The scoring write itself discards a result whose recipe changed while it was being scored (DEC-112).

### 22. Model features

**Threads through:** FEAT-60 (sets the pattern with Recipe Import), FEAT-61 to FEAT-65, FEAT-66 and FEAT-67 (health scoring), FEAT-74 to FEAT-77 (AI meal planning), FEAT-82, FEAT-86 and FEAT-87 (evals), and any future feature that calls a model.

Every model feature follows the rules in DEC-110 and is built the same way (DEC-109). A new feature that skips a step drifts from the others, and the drift is costly to undo once a second provider or model is in play. The checklist:
- **Its own seam.** One narrow, domain-level interface per feature (`RecipeReader`, `RecipeScorer`), never a shared "AI service". It has an adapter per provider and a `fake` adapter for tests and e2e.
- **Config.** `<FEATURE>_ADAPTER` and `<FEATURE>_MODEL` in `config.ts`, validated by Zod. Config refuses `fake` in production. Where the provider has an effort setting, `<FEATURE>_EFFORT` too, since a level means different things on different models.
- **Rules outside the seam.** Input preparation happens before the seam, and the feature's normaliser runs after it, on every adapter's output (schema, plain text, household references). Adapters only call the model.
- **Logging.** Through one shared helper that takes a `feature` field and logs metadata only: `reqId`, feature, adapter, model, tokens, latency, outcome. The same helper saves each line as a `model_usage` row with an estimated cost (DEC-119), so every call to it is awaited, outside any transaction. A new model goes in its price table, `prices.ts`. No prompt or model text in logs, rows or Sentry (DEC-104).
- **Evals.** One eval runner that takes any feature's inputs and any adapter. Each feature brings its own inputs. The runner arrives with FEAT-82 and the Plan Proposal set. FEAT-86 adds Health Score's, and FEAT-87 Recipe Import's.
- **Data flow.** The feature's DEC names any new data it sends to a provider.
- **Shared code is helpers, not seams:** the provider client setup, provider error sorting, the logging helper, plain-text stripping and the structured-output schema helper (all in `backend/src/lib/model-features/`), and the eval runner.
- **A real call before the first deploy.** The `fake` adapter can't catch a provider's limits. Recipe Import shipped with a schema Anthropic refused on every request, so send one real request through the real adapter before a model feature first deploys.

**Named triggers:** the first model feature that can't finish within one request decides background work at its kick-off, against auto-stop (DEC-64) and the lack of a scheduler. Health scoring settled it for itself with no background work: the browser drives scoring one request per recipe (DEC-112). AI meal planning assumes a 14-day Plan Proposal fits in one request, and FEAT-74's kick-off times a real call to confirm it. If it doesn't fit, the trigger fires there (DEC-117). The first feature that needs streamed output decides the tRPC link change against cross-cutting #16.

### 23. Settling Reservations

**Threads through:** FEAT-78 (the helper and the Storage screen), FEAT-80 (the shopping list), FEAT-81 (the planner and Plan Proposals), and any future read that shows what's held or what a plan will use.

A Reservation leaves storage once the day it's needed has passed, but nothing runs on a schedule: Fly auto-stops (DEC-64) and there is no job runner. So **every read that shows held stock, or plans against it, calls `settleReservations` from `backend/src/lib/stock-settlement.ts` first**, inside a `withTransaction`. A read that skips it shows food that has already been eaten. The helper deletes each due Reservation and lowers its Stock item in one statement, so two reads at once can't count one Reservation twice (DEC-118). From FEAT-84, it also records what each shopping line's Reservations settled, so the list doesn't ask for that food again. Today comes from `dateUtils` (DEC-33).

**Named trigger:** if a background job runner ever arrives, settling moves to it, and this list of call sites is the checklist for removing them.

---

## Summary

**53 features across 6 phases.**

Phase 1 (infrastructure & CI) lays plumbing — 8 features, mostly small. Phase 2 (database & auth) is 8 features with one chunky schema split into three. Phase 3 (recipes & ingredients) is 10 features, the largest concentration because it includes the recipe editor's complexity. Phase 4 (meal planner) is 9 features including account deletion (placed here because all user-FK'd tables must exist first). Phase 5 (shopping list) is 7 features including the PWA and offline behaviour. Phase 6 (observability & deploy hardening) is 11 features, several of them documentation and measurement rather than code.

The 21 cross-cutting concerns above are not extra features — they are *patterns and decisions that the early features establish on behalf of the later ones*. Investing slightly more time in FEAT-09, 17, 19, 21, and 31 to get the reusable shapes right pays back across the rest of the project.

The highest-value places to spend the first day or two of extra care are: (1) the `/shared` Zod schema layout (FEAT-01/04), (2) the `pickable-recipes` helper shape (FEAT-19), (3) the optimistic-update hook (FEAT-31), and (4) the shopping-list DTO (FEAT-36). Mistakes in any of these compound through five or more downstream features.
