# Lofty's Larder

A single-household web app for managing recipes, planning meals across custom date ranges, and generating aggregated, category-grouped shopping lists.

## Why

Two cooks sharing one kitchen want one dataset: a library of recipes, a meal plan they can both edit from their phones, and a shopping list that adds up exactly what the plan needs. Off-the-shelf planners assume per-serving data entry, snapshot recipes so edits don't propagate, and bolt on features that two people who already cook don't need. Lofty's Larder is deliberately narrow: whole-recipe quantities scaled by serving count, recipes referenced by FK so edits flow through to plans, and a shopping list that's a printable, offline-readable checklist. It is built for one household — not a SaaS product.

## Status

Honest state: **all six build phases are implemented in code, but the project has not completed its human verification gate or a real production launch.** It is best described as feature-complete and pre-launch, not "shipped."

What's in the tree and working:

- **Backend** — Fastify + tRPC + Drizzle. Procedures for health, ingredients, recipes, recipe drafts, recipe imports, plans, slots, shopping list, storage, plant points, uploads, and user/account. Recipe imports read pasted text, 1–8 images uploaded straight to Cloudinary, a web link, a saved web page pruned in the browser, or a PDF of up to 8 pages uploaded straight to Cloudinary (its page count checked through Cloudinary's Admin API), through a swappable model reader (Claude via the Anthropic SDK in production, a fake one in tests) into an import draft, and create the reviewed recipe in one transaction, keeping an image import's images or a PDF import's PDF as its Originals. Discarding an image or PDF import deletes its uploads from Cloudinary. Health scoring sends a recipe's ingredient lines, steps and nutrition through a second swappable model seam for an AI health score from 1 to 10 with a summary and an optional Suggestion, discards a result whose recipe changed while it was being scored, and says which recipes need a score; 30 scores per user per hour. A day and plan Health Score averages the eaten dishes’ scores by eaten servings, computed on read. Storage holds Stock items in the Freezer, Fridge and Pantry; plans and shopping lists reserve them, and a Reservation leaves storage once its day has passed. Migrations cover auth, the recipes domain, meal plans, shopping-list items and storage.
- **Frontend** — Vite + React + TanStack Router/Query + shadcn/ui. Sign-in, first-run name onboarding, settings, a home dashboard (the active plan's meals for today plus the rest of the week), ingredient dictionary, recipe browse (name search plus tag, source, time, ingredient and health score filters, kept in the URL), recipe import from pasted text, 1–8 photos, screenshots or scans, a web link, or a PDF, text, Markdown or saved web page file picked or dropped anywhere on the page (the backend fetches a linked page behind an SSRF guard and reads its schema.org recipe data when it has some, and reads a saved page the same way without a fetch; a text file opens in a box to trim first; a password-protected PDF is refused before upload; Import Review shows the original beside the proposal, a PDF as its pages, marks what the reader estimated, and nothing is saved until "Create recipe"; imports in progress can be resumed or discarded), detail ("View original" for a recipe imported from images, or its PDF in a new tab, a servings stepper that rescales amounts, the ingredients each method step uses, nutrition per serving, labelled when it's an estimate, and the AI health score with its summary, Suggestion and Rescore), cook mode (a gather screen with tick boxes on the scaled ingredients, then one method step per screen in large type, with the screen kept awake; opened from the recipe page or from a dish being cooked on the planner or home page) and editor, recipe cards with a "7/10" AI health score chip, scores made in the background after Save & Finish and after "Create recipe", "Score them" on Settings for every recipe that needs one (two at a time, until the hourly limit), planner grid with drag-to-assign, each dish's AI health score on its slot card and in the Recipe Bank, an AI day and plan Health Score beside the plant points and dish names that link through to their recipe at the portions being cooked, plan list, "Plan with AI" (a wizard for a new plan: dates, who's eating, Fixed meals including Batches to cook, and an optional Brief, then Plan Review, where AI-badged suggestions, including Batches and the leftovers that eat them, can be swapped, discarded, restored, suggested again one meal at a time (30 an hour, apart from the 5 whole plans), or proposed again with a note, with shortfalls and "left in plan" shown, before Apply creates the plan; off while offline), shopping list (what's held in storage is taken off what's left to buy, and Staples sit inline in their categories), and storage (Stock items with a Use-by in the Fridge, Staples marked in stock, running low or out, portions stored from a planned dish, meals eaten from storage as Leftovers or by using a frozen base, and a Storage Review that puts away bought food). Component tests alongside each page.
- **Auth** — an 8-digit code emailed via Better Auth + Resend and typed into the app, gated to an allow-list. No passwords. Works inside the installed PWA (DEC-114). New users are created without a name and must set one at a `/welcome` gate before the app unlocks.
- **PWA** — service worker + manifest; network-first cache for the shopping-list read with offline check-state queue and reconnect sync. (Icons are placeholder art — final brand assets are tracked separately.)
- **Observability & ops** — Pino → Axiom with `req.id` propagation, Sentry front + back with PII scrubbing, rate limiting, explicit CSP, `/api/health`. Each model call, and what cooks did with its result, is kept in a `model_usage` table with an estimated cost; `OPERATIONS.md` has the queries. CI, deploy, and nightly `pg_dump` → R2 backup workflows are in `.github/workflows/`.
- **Tests** — Vitest + Testcontainers (backend), React Testing Library (frontend), and eleven Playwright critical-path specs including an `axe-core` a11y spot-check.

What's outstanding / not done:

- **Not built:** FEAT-68 to FEAT-70 (the rest of health scoring), FEAT-82, FEAT-86 and FEAT-87 (model evals). Each FEAT's Status line in `docs/feature-specs.md` says whether it shipped, and checks only a person can do are listed under Waiting on you in `docs/session-notes.md`.
- **Restore drills have not been rehearsed.** `OPERATIONS.md` documents both restore paths and rollback, but the rehearsal log is empty — the procedures are written and reviewed, not yet validated against a real cluster.
- **Cold start rests on one sample** (FEAT-52). The one true cold start measured, 3.03 s, was treated as at the 3-second budget, so auto-stop stayed on. `docs/measurements.md` records it; FEAT-52 asked for several.

## Running it

There is no public demo — it's a private, allow-list-gated single-household app. To run locally:

**Prerequisites:** Docker (Compose v2), Node (version pinned in `.nvmrc`, `nvm use`), pnpm 10.x.

```sh
pnpm install

# Postgres (port 5433; creates lofty_dev, lofty_test, lofty_e2e with pg_trgm)
cp .env.example .env
docker compose up -d postgres

# Backend — edit BETTER_AUTH_SECRET, RESEND_API_KEY, MAGIC_LINK_ALLOWED_EMAILS
cp backend/.env.example backend/.env
pnpm --filter backend dev        # http://localhost:3000

# Frontend (separate terminal)
pnpm --filter frontend dev       # http://localhost:5173, proxies /api/* to backend
```

The backend refuses to boot without its required env vars (validated at startup). A real Resend key is only needed for a sign-in code email to actually arrive; code requests for addresses not on `MAGIC_LINK_ALLOWED_EMAILS` are silently dropped. Smoke test: open `/sign-in`, enter an allow-listed email, type the code from the email. See the git history of this file for the fuller dev runbook (gate checks, PWA notes, e2e setup).

**Quality gates** (same as CI):

```sh
pnpm format:check && pnpm -r lint && pnpm -r typecheck && pnpm -r test
```

## Architecture

A pnpm monorepo with three workspaces: `/backend` (Fastify + tRPC + Drizzle), `/frontend` (Vite/React), and `/shared` (the type pipeline — shared Zod schemas and a type-only export of the tRPC `AppRouter`). The backend's tRPC router is the single source of truth for API shapes; the frontend imports its *type* (not runtime) and calls procedures with full inference via `@trpc/react-query`, so there's no codegen and no possible front/back drift. Forms validate against the same Zod schemas the procedures use. In production a single Fly.io app serves the API at `/api/*` and the built frontend at the root (same-origin, no CORS); in dev, Vite's proxy reproduces same-origin against a separate Fastify process. Full strategy, data model, and build order in [`docs/plan.md`](docs/plan.md).

## Stack

| Concern | Choice | Why |
|---|---|---|
| Frontend | React + Vite | Fast dev loop; clean fit with shadcn/ui and TanStack |
| Routing | TanStack Router | Typed routes; planner date range lives in URL search params |
| Server state | TanStack Query via `@trpc/react-query` | Caching + optimistic updates for snappy slot assignment |
| Forms | React Hook Form + Zod | Same Zod schemas as the API; minimal re-renders |
| Styling | Tailwind + shadcn/ui | Utility-first; components owned outright; dark mode built in |
| Backend | Fastify | Native async, first-class TS types, low per-request overhead |
| API contract | tRPC | Typed RPC for one TS client + one TS server; no codegen, no drift |
| Validation | Zod | One validation library end-to-end |
| Database | PostgreSQL (Fly Postgres prod, Docker dev) | Trigram search, mature, in-region private networking |
| ORM | Drizzle | Schema-as-code + migrations; SQL-like queries without losing types |
| Search | `ILIKE` + `pg_trgm` GIN index | Indexed substring search; trivial upgrade path to FTS |
| Auth | Better Auth + Resend email codes | Passwordless removes all credential management; a typed code signs in the installed PWA, where a link would open the browser |
| Media | Cloudinary direct browser upload | Binary never touches the API path |
| Logging / errors | Pino → Axiom; Sentry front + back | Structured logs + symmetric error capture with PII scrubbing |
| Host | Fly.io (`lhr`, auto-stop) behind Cloudflare | Docker-native, idle-cheap, edge caching + TLS |
| Tests | Vitest + Testcontainers, RTL, Playwright | Real Postgres in tests; component + critical-path E2E |
| CI/CD | GitHub Actions + `flyctl` | Sufficient at this scale; deploy on push to `main` |

## Decisions and trade-offs

A few of the more consequential ones — the full log (86 entries) is in [`docs/design-decisions.md`](docs/design-decisions.md):

- **Recipes are referenced by FK, never snapshotted onto slots (DEC-22).** Editing a recipe propagates to past plans. Snapshotting was rejected as copy-on-assign complexity for a problem nobody at household scale has; the shopping list's quantity-bound check-reset covers the only mid-shop surprise.
- **Single enforced unit per ingredient (DEC-18).** Shopping-list aggregation stays a pure sum with no conversion table. The cost is paid by the data-entry user (manual conversion), not the cooking user.
- **Single-household MVP with a multi-tenancy-*ready* schema (DEC-17).** Domain tables carry `householdId` and code reads a `CURRENT_HOUSEHOLD_ID` constant — but there's no scope resolver, no membership joins. The future tenancy mechanism is unknown enough that pre-building an abstraction would likely fit none of them.
- **Last-write-wins everywhere (DEC-36).** No row-version columns, no locks. "Last device to sync wins" is the accepted shopping-list trade-off; a CRDT-lite design is the named upgrade path if real conflicts appear.
- **All user text is plain text (DEC-49).** No markdown, no HTML, no `dangerouslySetInnerHTML` — React's escaping is the XSS mitigation.
- **No staging environment (DEC-65).** Migrations run against prod via Fly `release_command`. Testcontainers tests (exercising the actual SQL Drizzle emits) plus rehearsed restore drills are the mitigation.
- **Account deletion is tombstoning, not cascade (DEC-29).** A leaving cook can't take the shared library with them; `addedBy`/`createdBy`/`chefUser` columns go null.

## Roadmap / non-goals

This project's negative space is documented as carefully as its features. Pantry tracking, AI suggestions, cross-household sharing, grocery-API integration, dietary/allergen filtering, and per-user timezones are explicit non-goals — each with the reasoning and the condition that would force a revisit. Deferred decisions (multi-tenancy mechanism, shopping-list conflict resolution beyond LWW, email-provider fallback, always-on vs auto-stop) are tracked with their trigger conditions. See [`docs/non-goals.md`](docs/non-goals.md).

## License

No license. This is a private, single-household project — not published for reuse or distribution. All rights reserved.
