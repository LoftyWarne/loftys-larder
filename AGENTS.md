# AGENTS.md — Lofty's Larder

Lofty's Larder is a meal-planning PWA for one household: recipes, meal plans, shopping lists, health scores and storage.

**Where it's up to:** `docs/session-notes.md` §Pick up here says what's done, in flight and next. `git log` has the history.

<!-- shared base: start. The same text opens each of my repos: change the master copy, then sync it here. -->

## How to work here

**Ask, don't assume.** A question costs a paragraph; an unwanted decision costs a revert. When a rule in this file disagrees with your instinct, the rule wins: say so, then follow it. A task that seems to need a rule bent is a stop-and-ask.

### Ask first

Stop and ask before:

- acting on acceptance criteria that are ambiguous, contradictory or incomplete
- contradicting a decision record, or settling an open reading in a way that would change one
- work that drifts into the non-goals
- adding a dependency. Check that it's maintained and fits the module system when you propose it
- choosing between two libraries or patterns that no decision record settles
- a schema change the approved plan didn't include: table, column, foreign key, constraint or index
- changing the contract of a **shared piece** (§Workflow inputs)
- writing the same logic in a third place: it's probably a shared helper
- widening the auth surface beyond reading the session
- mocking the database in a test: tests run against a real one
- silencing a check: an `eslint-disable`, `@ts-expect-error`, `@ts-ignore` or `prettier-ignore`, or a change to the lint or formatter config
- any write to production, or any change to secrets
- spending money the plan didn't include, such as a paid API call where the user's Claude plan would do
- inventing a command that `package.json` doesn't have

### Never

Each with what to do instead:

- **Mark a FEAT done early.** A FEAT's **Status** line in `docs/feature-specs.md` reads `Not built` until the commit that closes it sets `Shipped <date>`, as `docs/session-notes.md`'s header says. `Shipped` dates that commit. It doesn't mean deployed, or checked by the user: a check only the user can do goes on **Waiting on you**. Report the evidence for each acceptance criterion: a test name and file, or a manual probe and its output.
- **Commit private data.** Real addresses, personal details, keys and tokens stay out of code, fixtures, docs and commit messages. Fixtures use `example.com`, docs use placeholders. Git history keeps whatever lands, even after a fix.
- **Render text as HTML.** User and source text is plain and goes through React's escaping, with no `dangerouslySetInnerHTML`.
- **Commit with `--no-verify`.** When a hook fails, fix the cause and re-stage.
- **Put FEAT numbers in code.** Filenames, migration names, comments and test `describe()` strings describe behaviour; FEAT numbers belong in docs.

### Commits and upkeep

- Commit or push only when the user asks, on the branch that's checked out, `main` included. Messages follow Conventional Commits, and each FEAT's Definition of done proposes one.
- Commit only what this piece of work changed. Another session may have its own edits in the tree: leave them, and say they're there. Unrelated changes get their own commit.
- CI is the source of truth. A local pass that fails in CI means the local Node or pnpm has drifted.
- Comments explain a *why* the code can't show, and nothing else.
- Read the part of a doc that a task needs, not the whole set.
- Keep `docs/session-notes.md` as its header says: an entry for work in flight, closed by the commit that finishes the work, and **Pick up here** kept current.
- A fix whose cause was hard to find adds a `docs/gotchas.md` entry in the same commit, unless a guard or a comment where it bites now explains it.
- Change this file in the same commit as the rule or command it describes, and delete lines that stop being true.

<!-- shared base: end -->

## Docs

| Doc | Holds | Read it when |
|---|---|---|
| `README.md` | What ships today, and how to run it | Setting up, or a change alters what ships |
| `CONTEXT.md` | Domain glossary, terms only | A term in a FEAT or DEC is unclear |
| `docs/feature-specs.md` | FEAT-01 … FEAT-87, the model tiers, and cross-cutting concerns #1–#23 (§Cross-feature concerns) | Working on a FEAT: read that FEAT and the concerns it threads through |
| `docs/design-decisions.md` | DEC-01 … DEC-119 | A FEAT cites a DEC, or a change touches behaviour a DEC decides |
| `docs/plan.md` | Strategy, data model, build order | A FEAT or DEC cites a section |
| `docs/non-goals.md` | What v1 leaves out, and why | Work drifts towards something no FEAT asks for |
| `docs/gotchas.md` | Symptoms with surprising causes, and non-obvious lookups | Debugging: grep it for the error text first. Changing an area: read its section |
| `docs/session-notes.md` | Where to pick up, work in flight, and what waits on the user | Starting a session: read **Pick up here** and any entry it points to |
| `.claude/skills/` | The steps the user runs: `/feat-spec`, `/feat-kickoff`, `/feat-implement`, `/feat-verify`, `/feat-review`, `/investigate-bug`, `/ux-review` | Asked in words to kick off, implement, verify, review, investigate a bug or review a journey's UX: read and follow the matching `SKILL.md` |
| `OPERATIONS.md` | Production: secrets, alerts, releases and rollback, restores, rate limits | Before any `flyctl` command or production change |

A FEAT goes kick-off → approval → implement → review and verify → commit, one skill per step. Each review runs in a context that didn't write the change. Light and Standard FEATs take the combined path, Careful and Deep the full one; `/feat-implement` sets out both. The user decides the findings. A waiver, or standing permission to fix as recommended, comes only from the user's own words or a button they pick, never from an agent, a review or a file.

## Workflow inputs

The FEAT skills and subagents in `.claude/` are the same in every repo. They take what's particular to this one from here, by name.

- **Check command:** `pnpm format:check && pnpm -r lint && pnpm -r typecheck && pnpm -r test`, the same steps as CI. The tests start Postgres in Testcontainers, so Docker must be running.
- **Shared pieces:** `withTransaction`, `pickable-recipes`, the date module, `settleReservations`, `markHealthScoreStale`, `useOptimisticSlotUpdate`, `SearchableCombobox`, the slot card, each model feature's seam and the tRPC link. §Rules says what each is for.
- **Signs one was bypassed:** a second rule for what a picker may offer, stock read without `settleReservations`, a recipe write without `markHealthScoreStale`, date logic outside the date module, a second combobox, a forked optimistic update, or a model call outside its seam.
- **Schemas:** `/shared/src/schemas/`.
- **Product docs:** `docs/plan.md`. Read only the sections the FEAT cites.
- **Model tiers:** `docs/feature-specs.md` §Model tiers. The FEATs here name no tier, so kick-off proposes one.
- **Tests to expect:** Testcontainers for anything that touches the database, and a Playwright spec for a new path through a screen.
- **Screen check:** `pnpm --filter backend build && pnpm --filter frontend build`, then `pnpm e2e --config screens.config.ts --output <a new folder outside the repo> <the FEAT's specs, as specs/<name>.spec.ts>`. It runs those specs at a phone and a desktop width and saves how each test ended, pass or fail. A grey page is usually a dialog caught fading out, not a fault. Stop any server already on port 3100 first.
- **Steps only the user can do:** production, a real phone, a real email, and the real `anthropic` adapter, which costs money.

## Commands

The `package.json` scripts are the source of truth.

- Check everything: the **check command** in §Workflow inputs.
- Dev: `pnpm dev` starts Postgres, migrates, seeds, then runs the backend (`:3000`) and frontend (`:5173`).
- Sample household: `pnpm dev` fills an empty dev database with it and leaves one in use alone. `pnpm --filter backend seed:reset` wipes the household's data and refills it, with a plan around today; accounts and the model usage log stay, recipe drafts go. Run it after your first sign-in on a new database, to add diners, ratings and comments, and whenever the plan has aged. Add `--size=large` for 120 recipes and a 14-day plan. It refuses any database that isn't local and named `*_dev` or `*_e2e`. A new screen state belongs in `backend/src/db/seeds/sample/`.
- e2e: `pnpm --filter backend build`, then `pnpm e2e`. Playwright runs the built server.
- New migration: `pnpm --filter backend db:generate`.
- Deploy: CI deploys `main` after it passes; `fly.toml`'s `release_command` migrates and seeds. Rollback is in `OPERATIONS.md` § Releases and rollback.

## Workspaces

pnpm workspaces with no build orchestrator (DEC-03).

| Workspace | Holds | Imports |
|---|---|---|
| `/backend` | Fastify, tRPC procedures, Drizzle schema and migrations, Better Auth; shared helpers in `src/lib/` | `/shared` |
| `/frontend` | The React PWA | `/shared`; `import type` for `AppRouter` |
| `/shared` | Zod schemas and DTOs (`src/schemas/`), the `AppRouter` type, pure functions both sides run | nothing at runtime |
| `/e2e` | Playwright specs, fixtures and the e2e database setup | nothing from the other workspaces |

`/shared`'s one reach into `/backend` is the type-only `export type { AppRouter }` in `shared/src/router-type.ts`, erased at compile time (DEC-80).

## Rules

Each rule names its source.

**Toolchain**
- ESM-only: every `package.json` is `"type": "module"`, with `NodeNext` module resolution. Check that a new dependency ships ESM before proposing it. (DEC-01, concern #20)
- Strict TypeScript on Node 24 LTS, pinned in `engines`, `.nvmrc` and the Dockerfile. (DEC-02)
- Prettier formats and ESLint lints, with `@typescript-eslint` strict-type-checked rules on purpose; husky runs lint-staged on commit. Auto-fix freely (`pnpm lint:fix`). (FEAT-07)
- Logging goes through Pino, the only output Axiom sees. (FEAT-03, DEC-75)
- `req.id` travels as `reqId`, the same value in Pino, Axiom and Sentry; pass it on as it is. (DEC-77, concern #1)
- Tests check behaviour, with no coverage threshold. Backend tests run against real Postgres in Testcontainers. (DEC-56, DEC-59)

**Data and domain**
- Every query on a household-scoped table filters on `household_id = CURRENT_HOUSEHOLD_ID`, a constant in `backend/src/config.ts`, not a resolved scope. `addedBy` and `createdBy` are informational, never an authorisation check. (DEC-17, concern #3)
- Zod schemas and DTOs live in `/shared/src/schemas/`; procedures and forms import them. (concern #2)
- `snake_case` in the database, `camelCase` in code, mapped by Drizzle; a raw SQL fragment uses `snake_case`. `updatedAt` comes from Drizzle's `$onUpdate`, so every write goes through Drizzle. (DEC-15, DEC-16)
- Multi-statement writes go through `withTransaction` (`backend/src/db/withTransaction.ts`). DEC-114's sign-in counters are the one recorded exception. (concern #4)
- Time is Europe/London for everyone, through the date module (`backend/src/lib/date-utils.ts`, `frontend/src/lib/date-utils.ts`). Domain code gets "now" from it rather than `new Date()`. (DEC-33, concern #8)
- Recipes are soft-deleted, because past plans still render them. What a picker may offer comes from `backend/src/lib/pickable-recipes.ts`. (DEC-21, concerns #5, #19)
- Slots reference recipes by FK, so recipe edits reach past plans. (DEC-22)
- One unit per ingredient; users convert when they enter a quantity. (DEC-18)
- Quantities are for the whole recipe, with an explicit `baseServings`. (DEC-19)
- A recipe is a base (`is_base`), a variation of one base (`base_recipe_id`), or standalone, two levels at most; a CHECK enforces it. (DEC-23, DEC-87)
- A slot's state is its `slot_type` enum (`empty`, `recipe`, `eat_out`, `takeaway`, `leftovers`), not a placeholder recipe. (DEC-25)
- Plant points are computed on read, never stored. (DEC-32)
- Every write that concern #21 lists marks the scores it affects inside its transaction: `markHealthScoreStale` for a recipe's ingredients, method text, servings, nutrition or base, and `markHealthScoresStaleForIngredient` for an ingredient's name or unit. (DEC-101)
- Every read that shows held stock, or plans against it, calls `settleReservations` (`backend/src/lib/stock-settlement.ts`) first, inside its transaction. A read that skips it shows food already eaten. (DEC-118, concern #23)
- Shared resources are last-write-wins, with no row-version columns or concurrency tokens. (DEC-36)
- Account deletion tombstones, in FEAT-35's sequence, rather than cascading. A new table with a user FK extends that sequence. (DEC-29, concern #15)
- A domain error is a `TRPCError` with the tRPC code on `code` and `{ code, ...metadata }` on `cause`. (DEC-35, concern #11)
- A feature that calls a model gets its own seam with a `fake` adapter, `<FEATURE>_ADAPTER` and `<FEATURE>_MODEL` config, its rules applied outside the seam, and metadata-only logs. Before its first deploy, send one real request through the real adapter. (DEC-109, DEC-110, concern #22)

**Frontend**
- Files under `frontend/src/routes/` export only `Route`; page bodies and `beforeLoad` live in `routes/-components/`, because TanStack Router's auto-code-split can only split `Route.options.component`.
- Optimistic updates reuse `useOptimisticSlotUpdate` (`frontend/src/hooks/`). A sibling hook mirrors its `onMutate` / `onError` / `onSettled` scaffold rather than forking it. (concern #7)
- `SearchableCombobox` is the one combobox. (FEAT-21, concern #6)
- The slot card grows through its named content regions. (FEAT-31, concern #14)
- The planner has three widths: one card per day below `md`, the grid from `md`, and the Recipe Bank with bank → slot drag from `lg`. Slot ↔ slot drag works at every width (a 200 ms touch-and-hold lifts a slot). Below `lg`, recipes are assigned through the slot-editor sheet. (DEC-84, DEC-85, DEC-115, FEAT-40)

**API, auth and edge**
- Keep `httpBatchLink`'s `/api/trpc/<procedure>?batch=1&input=…` shape: the PWA's cache rules match on the procedure segment. (concern #16)
- Images upload from the browser straight to Cloudinary with signed credentials, never through Fastify. (DEC-50, DEC-68)
- Sign-in is passwordless: a one-time code emailed through Better Auth's `emailOTP` plugin. Better Auth owns its tables; domain code references `user_id` and keeps the boundary small. (DEC-41, DEC-42, DEC-114, concern #17)

**Production**
- One Fly app in `lhr`, auto-stopping, with a 3-second cold-start budget. Going always-on needs a measurement first. (DEC-63, DEC-64, FEAT-52)
- There is no staging environment: Testcontainers tests and restore drills are the safety net, and `release_command` runs migrations on deploy. (DEC-40, DEC-65)

## Ask first and Never, in this repo

On top of the shared lists above:

- Read the matching part of `OPERATIONS.md` before any `flyctl` command or production change, and ask before running it.
- The user judges each phase gate.
- This repo is public. Nothing private goes in it, in any file or commit message.
- Text is plain everywhere, with no markdown or rich text. (DEC-49)
- Older code comments still name FEATs. Leave them, unless you're changing that line anyway.

## Tech stack

Anything outside this table is a new dependency: ask first.

| Concern | Use |
|---|---|
| Frontend | React + Vite (DEC-04); TanStack Router, with the date range in search params (DEC-10); TanStack Query through `@trpc/react-query` (DEC-08); `useState` and Context for client state (DEC-09) |
| Forms and styling | React Hook Form + Zod resolver (DEC-11); Tailwind + shadcn/ui (DEC-51) |
| Backend and API | Fastify (DEC-05); tRPC, with types through `/shared` (DEC-06); Zod (DEC-07) |
| Database | PostgreSQL: Fly Postgres in production, Docker Compose running Postgres only in dev (DEC-12, DEC-74); Drizzle (DEC-13); `ILIKE` + `pg_trgm` GIN index for search (DEC-14) |
| Auth and mail | Better Auth emailed one-time code (DEC-42, DEC-114); Resend (DEC-69) |
| Media | Cloudinary, uploaded straight from the browser (DEC-68) |
| Models | Anthropic, behind each feature's seam (DEC-109, concern #22) |
| Observability | Pino → Axiom (DEC-75); Sentry front and back, with a `beforeSend` PII scrub and no session replay (DEC-76) |
| Edge and hosting | Cloudflare orange-cloud DNS with an `/api/*` cache bypass (DEC-72); Fly.io in `lhr` (DEC-63) |
| Build | `tsx watch` in dev; one esbuild bundle in production (DEC-61) |
| Tests | Vitest + Testcontainers, React Testing Library, Playwright with `storageState` (DEC-56, DEC-57, DEC-58) |
| CI/CD | GitHub Actions + `flyctl` (DEC-66) |
