# Lofty's Larder — Design Decisions

ADR-format log of every meaningful tech and architectural decision drawn from `plan.md` and `non-goals.md`. Each entry is one decision; cross-references list the features in `feature-specs.md` shaped by it and any `non-goals.md` entries that follow from it.

Decisions are numbered sequentially (`DEC-01` …) and grouped by category. A summary section at the end lists those most worth deep consideration when revisiting.

---

## Framework and Language

### DEC-01 — ESM-only across all workspaces

- **Chosen:** Native ECMAScript Modules in `/backend`, `/frontend`, and `/shared`. Every `package.json` declares `"type": "module"`; TypeScript uses `module: "NodeNext"`.
- **Alternatives:** CommonJS; dual ESM/CJS publishing per workspace.
- **Why it won:** Greenfield project — ESM is the forward direction across Node and the wider ecosystem. Top-level `await`, cleaner Vitest ergonomics, and no dual-package hazard. With Vite on the frontend and tRPC on the backend, ESM-first dependencies dominate the relevant ecosystem already.
- **Consequences (+):** Single module shape across workspaces; no `__dirname` workarounds; cleaner test setup.
- **Consequences (−):** A CJS-only dependency surfaces as `ERR_REQUIRE_ESM` at runtime, not at install — a real risk for older auth / email / observability libraries. Every new dependency must be ESM-vetted before pinning. Without `moduleResolution: "NodeNext"`, TypeScript silently accepts extension-less imports Node refuses to run.
- **Revisit when:** A load-bearing capability has only a CJS implementation, and wrapping it would cost more than relaxing the constraint. Unlikely.
- **Cross-refs:** FEAT-01 establishes; cross-cutting concern #20 enforces across every later FEAT.

### DEC-02 — Node.js LTS pinned, strict TypeScript

- **Chosen:** Node LTS pinned via `engines`, `.nvmrc`, and the Dockerfile. TypeScript in `strict: true` across all workspaces, single `tsconfig.base.json`.
- **Alternatives:** Floating Node version; relaxed `strict` flags; Bun or Deno.
- **Why it won:** Two-developer project benefits from boring, well-supported tooling. Strict TS catches shape errors at compile time and amplifies the value of the typed tRPC pipeline; without it, the type bridge between backend and frontend is a soft contract.
- **Consequences (+):** Same runtime everywhere (local, CI, prod). Compile-time errors instead of runtime ones at API boundaries.
- **Consequences (−):** Node LTS upgrades are a small periodic chore (`engines`, `.nvmrc`, Dockerfile, CI matrix). `strict: true` rejects some idiomatic JavaScript patterns; ramp-up cost for anyone unfamiliar.
- **Revisit when:** Node LTS major upgrades (every ~12 months) — not the decision itself, just the version. The strict-TS decision should not be revisited.
- **Cross-refs:** FEAT-01, FEAT-05 (Docker pinning).

### DEC-03 — pnpm workspaces with `/shared` as the type-pipeline carrier

- **Chosen:** Three pnpm workspaces — `/backend`, `/frontend`, `/shared`. `/shared` exports the tRPC router *type* and any Zod schemas used on both sides.
- **Alternatives:** npm or yarn workspaces; a single-package layout; turborepo or Nx on top.
- **Why it won:** pnpm's strict hoisting prevents phantom dependencies across the three workspaces — important because the frontend must not accidentally see a backend-only dep through hoisting. Content-addressable store keeps disk usage low for a small team. Three workspaces is below the threshold where a build orchestrator pays for itself.
- **Consequences (+):** Frontend imports backend types but cannot import backend runtime — caught at the workspace boundary. Single lockfile, single install.
- **Consequences (−):** pnpm's stricter resolution occasionally surprises tooling expecting hoisted layouts (some bundler plugins, older ESLint configs). The `/shared` workspace contract is touched by every feature; mistakes propagate widely.
- **Revisit when:** A fourth workspace appears with non-trivial build dependencies on the others — at that point a build orchestrator may earn its keep.
- **Cross-refs:** FEAT-01 establishes; cross-cutting concern #1 (the `/shared` Zod schema layout).

### DEC-04 — React + Vite as the frontend stack

- **Chosen:** React rendered via Vite's dev server (HMR) and `vite build` for production.
- **Alternatives:** Next.js, Remix, SvelteKit; CRA (deprecated).
- **Why it won:** A meta-framework's main wins (SSR, routing-as-framework, file-based RPC) don't apply to a logged-in single-household app. The dev loop is the dominant cost at this stage; Vite's HMR is the fastest available. Mature ecosystem fit with shadcn/ui and TanStack.
- **Consequences (+):** Fast HMR, simple build, no framework lock-in. Same React idioms anywhere.
- **Consequences (−):** Routing, data fetching, and SSR are all à la carte (TanStack Router, TanStack Query) — more pieces to wire by hand than a meta-framework. No SSR means the first render is a blank shell until JS executes; acceptable for an authenticated app behind a magic-link wall.
- **Revisit when:** SEO matters (it does not — auth-walled), or initial-load perception becomes a real complaint that a meta-framework would meaningfully fix.
- **Cross-refs:** FEAT-04.

### DEC-05 — Fastify as the backend framework

- **Chosen:** Fastify with `@fastify/helmet`, `@fastify/static`, `@fastify/cors`, `@fastify/rate-limit`, and the tRPC adapter.
- **Alternatives:** Express, Hono, Koa, NestJS.
- **Why it won:** Native async, first-class TypeScript types, low per-request overhead, well-maintained `@trpc/server/adapters/fastify`, and a plugin ecosystem covering every cross-cutting concern (helmet, static, rate-limit). Express's middleware ergonomics and dated typings would have cost more in friction than Fastify's relative learning curve does.
- **Consequences (+):** Plugins cover security, static serving, and rate-limiting without custom code. Per-request `req.id` is built in via Pino integration.
- **Consequences (−):** Smaller community than Express; fewer Stack Overflow answers for unusual cases. Plugin encapsulation can surprise people used to Express middleware mutating context freely.
- **Revisit when:** A required plugin disappears from maintenance with no replacement. Unlikely.
- **Cross-refs:** FEAT-03; FEAT-14 (auth pre-handler), FEAT-46 (rate limit), FEAT-47 (health), FEAT-48 (CSP).

### DEC-06 — tRPC for the API contract (no codegen, no OpenAPI)

- **Chosen:** tRPC end-to-end. The backend's router type is exported through `/shared` and consumed by the frontend via `@trpc/client` + `@trpc/react-query`. Procedures define inputs and outputs in Zod.
- **Alternatives:** REST + OpenAPI + codegen, GraphQL, hand-written fetch wrappers.
- **Why it won:** Single TS frontend + single TS backend means typed RPC produces zero drift — there is no IDL, no codegen step, no CI drift check, because frontend and backend share types through the type system itself. Forms validate against the same Zod schemas the API uses, eliminating form/API duplication.
- **Consequences (+):** Procedure-shape changes flow into the frontend at compile time. Single Zod codebase end-to-end. Optimistic updates via `@trpc/react-query` are straightforward.
- **Consequences (−):** Locks the API to a TS client — there is no language-agnostic contract. A third-party integration would need either OpenAPI generated from the router (possible) or a parallel REST surface. tRPC's URL shape (`/api/trpc/<procedure>?batch=1&input=...`) couples the PWA's Workbox cache patterns to internals (cross-cutting concern #16). Errors are tRPC-coded; mapping to UI states requires a frontend error link.
- **Revisit when:** A non-TS consumer appears (a mobile app in another language, a partner integration, a public API). At that point either generate OpenAPI from the router or expose a parallel surface — the migration is bounded but real.
- **Cross-refs:** FEAT-03 (server adapter), FEAT-04 (client setup), FEAT-17 onward (every procedure); cross-cutting concerns #9, #11, #16.

### DEC-07 — Zod as the single validation library

- **Chosen:** Zod for tRPC procedure schemas, environment-config parsing, and React Hook Form validation.
- **Alternatives:** Yup, Joi, Valibot, custom validators.
- **Why it won:** One schema library across forms, API procedures, and config means one mental model. React Hook Form + shadcn/ui ship Zod-first integration. tRPC supports Zod natively.
- **Consequences (+):** Schemas are reused between forms and the API — no duplicate validation logic.
- **Consequences (−):** Zod's bundle weight on the frontend is non-trivial (tens of KB after minification). If bundle size becomes a real concern, Valibot is a smaller compatible-ish swap, but the migration touches every schema.
- **Revisit when:** Frontend bundle size becomes user-visible (it will not at this scale) or Zod itself stalls.
- **Pinned version:** `zod@^4` (2026-05-21). `better-auth@1.6.11` already pulls `zod@^4` transitively via `@better-auth/core` and `better-call`; the v3 → v4 migration was done while the consuming surface was a single file (`backend/src/config.ts`) and `shared/src/schemas/*` was still empty. Closes the FEAT-14 open item recorded in session-notes 2026-05-21. `@hookform/resolvers` bumped to `^5` alongside (peer `react-hook-form ^7.55`).
- **Cross-refs:** FEAT-01, FEAT-03 (env loader), FEAT-21 (Recipe Editor forms), every tRPC procedure.

---

## State

### DEC-08 — TanStack Query for server state via `@trpc/react-query`

- **Chosen:** TanStack Query as the only server-state cache; `@trpc/react-query` produces hooks per procedure (`trpc.recipes.list.useQuery()` etc.).
- **Alternatives:** SWR; bespoke `useEffect` + state; RTK Query.
- **Why it won:** Caching, background refetch, and `onMutate`/`onError`/`onSettled` optimistic-update primitives map directly onto the planner's snappy slot assignment requirement. tRPC's React adapter is built on it. SWR is simpler but lacks the mutation lifecycle hooks that the optimistic pattern relies on.
- **Consequences (+):** Optimistic updates, automatic refetch on focus, query invalidation are all idiomatic. The same primitive supports the offline mutation queue (a strict superset).
- **Consequences (−):** Two mental models for state — server state in TanStack Query, client state in React. Easy to put something in the wrong place (e.g. derived UI state cached as a query). The optimistic-update pattern needs to be encapsulated in a shared hook or it drifts across five+ consumers.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-04 (client setup), FEAT-31 onward (every mutation), FEAT-43 (offline queue); cross-cutting concern #7.

### DEC-09 — React `useState` + Context for client state (no global store)

- **Chosen:** Plain React state and Context for client-only state. No Redux, Zustand, Jotai, or similar.
- **Alternatives:** Zustand (smallest), Redux Toolkit, Jotai, Recoil.
- **Why it won:** There is no concrete shared client-state need today. The planner's selection state (which recipe is selected in the bank) is screen-local; the theme preference is a single Context. A store added speculatively becomes the place every later state pattern goes, whether or not it should.
- **Consequences (+):** Fewer dependencies, smaller bundle, no global-state ceremony.
- **Consequences (−):** When a shared piece of client state does appear (e.g. an undo stack across the planner), the first one will have to introduce a store — and the question of "which one" will surface mid-feature.
- **Revisit when:** Two or more unrelated pieces of UI need to share non-server client state non-trivially. Zustand is the named first-reach.
- **Cross-refs:** FEAT-04, FEAT-16 (ThemeProvider as Context), FEAT-31.

### DEC-10 — TanStack Router with date range in URL search params

- **Chosen:** TanStack Router for strictly-typed routes and typed search params. The planner's date range lives in URL search params, not component state.
- **Alternatives:** React Router (less type-safe), Next.js app router (would require Next), Wouter (minimalist, no typed search params).
- **Why it won:** Typed search params on the planner's date range make shareable views work for free — copy URL, paste to other device, same view. Strict route typing catches route-changes that break links at compile time.
- **Consequences (+):** Browser back/forward navigates the planner. Date-range URLs are bookmarkable.
- **Consequences (−):** Newer than React Router; smaller community. Migrating route patterns (file-based vs code-defined) is non-trivial later.
- **Revisit when:** Library stalls — at which point React Router is the conservative swap.
- **Cross-refs:** FEAT-04, FEAT-15 (protected routes), FEAT-31 (date range in search params), FEAT-34.

### DEC-11 — React Hook Form + Zod for forms

- **Chosen:** React Hook Form with `@hookform/resolvers/zod`, integrated via shadcn/ui's `Form` primitives.
- **Alternatives:** Formik, controlled components written by hand, TanStack Form.
- **Why it won:** Minimises re-renders via uncontrolled inputs (matters on the Recipe Editor with many fields). Ships in shadcn/ui's primitives out of the box. Uses the same Zod schemas the tRPC procedures validate against — schema-as-truth.
- **Consequences (+):** Editor performance scales with form size. Same validation runs client- and server-side.
- **Consequences (−):** Uncontrolled-input model occasionally trips up integrations that expect controlled inputs (e.g. some custom autocomplete primitives).
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-04, FEAT-21 (Recipe Editor), FEAT-16 (Settings).

---

## Data

### DEC-12 — PostgreSQL as the database

- **Chosen:** PostgreSQL — Fly Postgres in production, Docker locally.
- **Alternatives:** SQLite (would have served two users fine), MySQL, MongoDB.
- **Why it won:** Native trigram extension (`pg_trgm`) for ingredient/recipe substring search without an external search service. Mature ecosystem, well-supported by Drizzle, in-region private networking via Fly Postgres. SQLite would simplify backup at the cost of losing trigram search and easy concurrent dev usage.
- **Consequences (+):** Trigram search built in. Standard SQL idioms.
- **Consequences (−):** Postgres is overkill for two-user traffic — most features could run on SQLite. Operating a Postgres cluster adds a connection-pool tuning surface and a real backup story (covered in DEC-71, DEC-73).
- **Revisit when:** Operating Postgres becomes the dominant ops cost. Migrating to SQLite would lose trigram search but is conceptually feasible.
- **Cross-refs:** FEAT-02, FEAT-09, FEAT-11, FEAT-12, FEAT-19 (search).

### DEC-13 — Drizzle as the ORM

- **Chosen:** Drizzle, with `drizzle-kit` for migrations and the `$onUpdate` hook for `updatedAt`.
- **Alternatives:** Prisma, Kysely, raw SQL via `pg`, TypeORM.
- **Why it won:** Schema-as-code with integrated migrations (Kysely is a query builder only; migrations bring-your-own). Queries read like SQL without losing types (Prisma's query layer is heavier and codegen-dependent). Lighter than Prisma, more complete than Kysely.
- **Consequences (+):** Migrations versioned with code. Type-safe queries that mirror SQL. Snake_case → camelCase mapping built in.
- **Consequences (−):** Younger than Prisma; rougher tooling around generated migrations (occasional manual edits). Some advanced SQL features need an `sql\`...\`` template fragment that escapes the type system. The `$onUpdate` hook on `updatedAt` is enforced at the application layer, not the DB — a query bypassing Drizzle would not update the timestamp (mitigated: all writes go through Drizzle).
- **Revisit when:** Drizzle stalls (Prisma is the conservative swap, with non-trivial migration cost — schema syntax differs).
- **Cross-refs:** FEAT-09, FEAT-10, FEAT-11, FEAT-12, FEAT-20, FEAT-27, FEAT-35.

### DEC-14 — Search via ILIKE + `pg_trgm` GIN index

- **Chosen:** Substring search on `lower(name)` with a `pg_trgm` GIN index on ingredients and recipes.
- **Alternatives:** Postgres FTS (`tsvector`/`tsquery`), Meilisearch, Algolia, Elasticsearch.
- **Why it won:** Trivial substring matching is what users want for "find an ingredient/recipe by name". Trigram-indexed ILIKE is fast on household-scale row counts (hundreds of recipes). FTS is more powerful but introduces tokenisation choices (stemming, stop-words) the household doesn't need. External search adds an entirely separate service.
- **Consequences (+):** No infrastructure beyond Postgres. No tokeniser to maintain.
- **Consequences (−):** No ranking beyond match presence; no weighted multi-field search; no language-specific stemming. Substring "marin" won't match "marinade" via stem; it will via trigram coincidence, which is fine for the dataset size.
- **Revisit when:** Ranking complaints surface, or cross-field weighted search becomes a real ask. Migration to FTS is bounded (an additional column + index).
- **Cross-refs:** FEAT-11, FEAT-19; non-goal: "Search upgrade path beyond ILIKE + pg_trgm".

### DEC-15 — `snake_case` columns in DB, `camelCase` in code

- **Chosen:** Database columns are `snake_case` (`base_servings`, `is_deleted`, `cooks_base_recipe_id`); TypeScript uses `camelCase` via Drizzle's name mapping.
- **Alternatives:** `camelCase` columns (requires quoted identifiers), `snake_case` everywhere (verbose in TS).
- **Why it won:** Postgres folds unquoted `camelCase` identifiers to lowercase. Either you quote every reference (`"basServings"`) and accept the noise forever, or you pick one convention per layer.
- **Consequences (+):** Idiomatic in both layers. Raw psql queries are pleasant.
- **Consequences (−):** Anyone reading raw SQL output then writing TS code translates names in their head. Drizzle handles it transparently — but a stray raw query in code must use the snake_case form.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-09, every schema feature.

### DEC-16 — `updatedAt` enforced via Drizzle `$onUpdate` (not relied on as convention)

- **Chosen:** Every domain table's `updatedAt` is set by Drizzle's `$onUpdate` hook, not by trigger and not by hoping every code path remembers.
- **Alternatives:** Postgres triggers; application-layer convention; ignore `updatedAt`.
- **Why it won:** Triggers are correct but hide behaviour from the codebase; convention rots. `$onUpdate` is explicit, declared with the column, and runs for every Drizzle write.
- **Consequences (+):** Timestamps consistent without thinking. Visible at the schema definition site.
- **Consequences (−):** A non-Drizzle write (raw SQL inside a migration, or a future direct-DB tool) bypasses the hook. Mitigation: all application writes route through Drizzle.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-09, every domain schema feature.

### DEC-17 — Single-household MVP; schema multi-tenancy-ready; `CURRENT_HOUSEHOLD_ID` as config constant

- **Chosen:** One `households` row seeded at migration time. All domain tables carry `householdId` FK. Application code reads `CURRENT_HOUSEHOLD_ID` from a config module. No `getCurrentScope()` resolver, no scope parameter threading through repositories.
- **Alternatives:** Full multi-tenancy from day one (RLS, subdomain routing, membership join table); no `householdId` at all and add later.
- **Why it won:** Schema-level readiness costs almost nothing (one FK column) and makes a future migration localised. Application-layer multi-tenancy machinery — scope resolvers, threading, RLS policies — is expensive and would be designed against an imagined access pattern. The right mechanism depends on what multi-tenancy *means* when it arrives (households inviting each other? recipe sharing? a SaaS product?).
- **Consequences (+):** Every query gets a `where householdId = CURRENT_HOUSEHOLD_ID` clause cheaply. Future multi-tenancy is one well-defined refactor away.
- **Consequences (−):** Every read carries a constant that has to be set in every environment (prod, test). `addedBy` / `createdBy` are informational, never authorisation predicates — easy to forget when adding a new domain action that one might assume scopes by user. If multi-tenancy is added and the mechanism is Postgres RLS, the `CURRENT_HOUSEHOLD_ID` config-constant pattern needs to be retired entirely rather than extended.
- **Revisit when:** A concrete second-household requirement appears, with stated semantics. Until then, no scope-resolver, no membership joins.
- **Cross-refs:** FEAT-09 (constant), FEAT-10 (schema), every domain procedure; non-goal: "Multi-tenancy mechanism (deferred)", "Recipe / meal-plan sharing across households".

### DEC-18 — Single enforced unit per ingredient

- **Chosen:** Each ingredient row carries one `default_unit_id`. Every recipe referencing it uses that unit; users convert manually when entering recipes from sources with different units.
- **Alternatives:** Multi-unit-per-ingredient with a conversion table.
- **Why it won:** Shopping-list aggregation becomes a pure sum — no conversion table to maintain, no rounding pathology, no unit collision (1 cup of flour + 100g of flour = ?). The conversion burden moves to the data-entry user, who has more context than the runtime.
- **Consequences (+):** Aggregation math is trivial and obviously correct. No unit-conversion infrastructure to test or break.
- **Consequences (−):** A real UX cost paid by whoever enters recipes from sources that don't match the chosen unit. Two cooks accept this; a wider audience might not.
- **Revisit when:** Entry friction from manual conversion becomes an adoption barrier — cannot happen at household scale.
- **Cross-refs:** FEAT-17 (procedure boundary enforcement), FEAT-21 (editor), FEAT-36 (aggregation); non-goal: "Multi-unit-per-ingredient support".
- **Amended (2026-10-03) by DEC-105.** On a Recipe Import the model proposes each quantity already converted into the ingredient's unit, and the cook approves or corrects it in Import Review. One unit per ingredient and no conversion table both still hold.

### DEC-19 — Whole-recipe ingredient quantities with explicit `baseServings`

- **Chosen:** Recipe ingredients are entered for the whole recipe. Every recipe carries a `baseServings` value. The shopping list scales by `qty × (slotServings / baseServings)`.
- **Alternatives:** Per-serving quantities.
- **Why it won:** Recipes in the wild are written "serves 4," not per-portion. Whole-recipe entry matches source material and lowers data-entry friction. `baseServings` is a single denominator the aggregator can scale by.
- **Consequences (+):** Source material maps directly to the editor. Aggregation has one well-defined formula.
- **Consequences (−):** A recipe whose `baseServings` is wrong skews every shopping-list quantity using it. Mitigated by visibility in the editor — `baseServings` is prominent, not hidden.
- **Revisit when:** Not anticipated; would be a foundational data-model change.
- **Cross-refs:** FEAT-11 (column), FEAT-21 (editor), FEAT-36 (aggregation); non-goal: "Per-serving recipe ingredient entry".

### DEC-20 — Surrogate key on `recipe_ingredients`; duplicate (recipe, ingredient) rows allowed

- **Chosen:** `recipe_ingredient_id int PK`; **no uniqueness** on `(recipe_id, ingredient_id)`.
- **Alternatives:** Composite PK `(recipe_id, ingredient_id)` with single row per ingredient; composite PK including `prep_type_id`.
- **Why it won:** A recipe may list the same ingredient with different prep types ("1 onion sliced" + "1 onion diced"). A composite PK with `prep_type_id` works but constrains future fields (a recipe needing two `diced` onion entries) and complicates ORM mapping. The surrogate key is simpler.
- **Consequences (+):** Editor allows duplicate lines without surprise. Aggregator sums correctly across duplicates.
- **Consequences (−):** No DB-level guarantee against accidental exact duplicates (1 onion sliced + 1 onion sliced added twice in the editor). Mitigated at the editor and procedure boundary.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-11, FEAT-20 (bulk replace), FEAT-36 (aggregation).

### DEC-21 — Soft-delete recipes for historical plan rendering

- **Chosen:** `recipes.is_deleted boolean DEFAULT false`. Deleted recipes are hidden from new pickers but remain in the table.
- **Alternatives:** Hard delete (would break past plans referencing the recipe); copy-on-assign snapshotting (would let hard delete work — see DEC-22).
- **Why it won:** Meal plans reference recipes by FK. Hard delete would either orphan plan slots or require snapshotting. Soft-delete is the cheapest way to keep history intact.
- **Consequences (+):** Past plans render correctly forever. The picker filter encodes the visibility rule in one place.
- **Consequences (−):** The "is this recipe visible in this context" rule grows variants (in pickers? in related lists? as a batch-recipe's base?) — codified in the `pickable-recipes` helper (cross-cutting concern #5). `INGREDIENT_IN_USE` errors must consider soft-deleted recipes too, which surprises ingredient deletion.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-11, FEAT-17 (`INGREDIENT_IN_USE`), FEAT-19, FEAT-20, FEAT-23, FEAT-26, FEAT-31; cross-cutting concerns #5, #19.

### DEC-22 — Recipe edits propagate to past plans (no snapshotting on assignment)

- **Chosen:** Plan slots reference recipes by FK. Editing a recipe's ingredients or quantities affects past plan plant-points and any not-yet-generated shopping list.
- **Alternatives:** Copy recipe contents into the slot at assignment time so later edits don't mutate past plans.
- **Why it won:** Snapshotting adds copy-on-assign storage and substantial complexity to every ingredient-mutation path. The problems it solves (post-hoc plant-points drift, mid-shop quantity changes) nobody is asking about at household scale. The shopping-list quantity-bound check-state reset (DEC-31) covers the only mid-shop surprise.
- **Consequences (+):** No snapshot storage. No "this plan's view of the recipe" divergence to reason about. Recipe corrections are retroactive — usually what the cook wants.
- **Consequences (−):** A typo correction on a recipe changes a past plan's plant-points history. A meaningful ingredient swap on a recipe changes a not-yet-shopped plan's shopping list. Mid-shop changes are absorbed by the quantity-bound check reset, not silenced.
- **Revisit when:** Past-plan integrity is required for an external reason (regulatory, sharing, public archive) — none currently in scope.
- **Cross-refs:** FEAT-11, FEAT-20, FEAT-36; non-goal: "Recipe snapshotting at slot assignment".

### DEC-23 — Three-way recipe model: base / serving variation / standalone

> **Amended by DEC-87** — the original two-level model also carried a
> `paired_recipe_id` full↔batch sibling link. Pairing has been removed; what
> remains is the three-way classification below.

- **Chosen:** Recipes carry `is_base boolean` and `base_recipe_id` (self-FK). A recipe is one of: a **base** (`is_base = true`), a **serving variation** (`is_base = false`, `base_recipe_id` set — depends on one base), or **standalone** (neither). CHECK constraint `recipes_base_xor_variation`: a recipe is either a base or a serving variation, never both — no nesting.
- **Alternatives:** Nested base recipes (a stock that feeds a sauce that feeds a meal); a "prep step" abstraction distinct from recipes; no batch concept at all.
- **Why it won:** Two levels cover every cooking pattern the household has surfaced (base → accompaniments). Nesting introduces cycle-detection, recursive plant-points traversal, and ambiguous aggregation paths for no observed use case.
- **Consequences (+):** Aggregator and plant-points traversal are bounded (one level deep). A serving variation auto-links to its base derivedly: when a slot in the same plan cooks that base, the supply is recognised with no stored link; otherwise a soft warning shows (the base may have been prepped in an earlier period). See DEC-24.
- **Consequences (−):** A recipe pattern needing three-deep composition would force a model change. The serving-variation-of-soft-deleted-base case adds a picker rule.
- **Revisit when:** A real meal pattern needs three-deep composition. Re-evaluation should weigh nesting vs. a separate "prep step" abstraction.
- **Cross-refs:** FEAT-11, FEAT-23, FEAT-32, FEAT-36, FEAT-41; DEC-87; non-goal: "Nested base recipes".

### DEC-24 — Cooked-base contribution on slots, decoupled from the meal's referenced base

> **Superseded by DEC-89.** The decoupling principle stands, but the per-slot
> `cooks_base_recipe_id`/`cooks_base_servings` fields are gone — a base cook is
> now a `cook_ahead` item in `meal_plan_slot_items`. Retained for history.

> **Reaffirmed (2026-06-25):** "decoupled" means decoupled from *slot type* too —
> the base-cook field is available on **any** slot (recipe, eat-out, takeaway,
> leftovers, empty), not just recipe slots. An earlier app-layer guard (a Zod
> refine restricting `cooks_base*` to `slot_type='recipe'`, plus a UI gate that
> only showed the section for serving-variation meals) was removed because it
> contradicted this decoupling and made "cook the base on a takeaway night,
> eat the variation later" impossible to express — so a later variation falsely
> warned of no supply. Supply for the warning stays keyed on the explicit
> base-cook field only (it carries the servings the shopping list provisions).

- **Chosen:** A slot can cook a base via `cooks_base_recipe_id` and `cooks_base_servings`, independent of whichever recipe the slot is *eating* — and independent of slot type. Today's lunch can eat one serving-variation recipe and cook a different base for tomorrow; a takeaway night can still prep a base.
- **Alternatives:** Force the cooked base to match the eaten recipe's `base_recipe_id`; no per-slot base cook (force a separate slot for the base).
- **Why it won:** Real cooking decouples "what we ate today" from "what I prepped for the week." A takeaway slot can still prep a base. The slot editor pre-suggests the meal's referenced base for ergonomics but doesn't force it.
- **Consequences (+):** Plan flow matches kitchen reality. Plant-points traversal de-duplicates the common case where the eaten and cooked bases are the same recipe.
- **Consequences (−):** Two recipe pickers on the slot editor instead of one. Aggregation has to add base contributions on top of meal-recipe contributions, and serving-variation meals must not double-count.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-12, FEAT-32, FEAT-36, FEAT-41.

### DEC-25 — Slot states modelled as an enum, not as dummy recipes

> **Amended by DEC-89.** The `slot_type` enum stays as the slot's status, but
> the `recipe_id`-iff-`slot_type='recipe'` CHECK is gone — dishes live in
> `meal_plan_slot_items` and the status↔items coupling is enforced in the app.

- **Chosen:** `slot_type enum('empty','recipe','eat_out','takeaway','leftovers')` with a CHECK ensuring `recipe_id IS NOT NULL` iff `slot_type = 'recipe'`.
- **Alternatives:** Reserved "Eat Out" / "Takeaway" / "Leftovers" recipe rows; nullable `recipe_id` only.
- **Why it won:** Dummy recipes pollute the picker, the search index, the related-recipes graph, and the rating tables for no semantic value. An enum makes the slot's nature visible in queries.
- **Consequences (+):** Aggregator can `WHERE slot_type = 'recipe'` to skip meal-recipe contributions cleanly. The picker doesn't have to hide special rows.
- **Consequences (−):** Adding a state ("packed lunch"?) requires a migration. The CHECK constraint must stay in lockstep with the enum.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-12, FEAT-30, FEAT-31, FEAT-36.

### DEC-26 — `paired_recipe_id` symmetry maintained at the application layer

> **Superseded by DEC-87.** Recipe pairing (`paired_recipe_id`) has been removed
> entirely; this decision and its symmetry transaction no longer apply. Retained
> for history.

- **Chosen:** Setting or clearing `paired_recipe_id` updates both sides of the pair within the recipe-save transaction. Not enforced as a database constraint.
- **Alternatives:** Postgres trigger maintaining symmetry; a separate `recipe_pairs` table with composite PK and a CHECK (the `related_recipes` pattern).
- **Why it won:** A trigger hides behaviour from the codebase. A separate join table is over-design for a one-to-one pairing. Transactional application-layer maintenance is visible, testable, and bounded.
- **Consequences (+):** Symmetry guarantee scoped to one well-tested code path.
- **Consequences (−):** A raw SQL update bypassing the application layer can break symmetry — no DB safety net. Requires explicit tests for the four state transitions (new pair, repair, clear, third-party transition) covered in cross-cutting concern #12.
- **Revisit when:** A second symmetric self-relation appears — at that point a generic pattern (the `related_recipes` shape) might be worth extracting.
- **Cross-refs:** FEAT-11, FEAT-23; cross-cutting concern #12.

### DEC-27 — `related_recipes` symmetric via composite PK with CHECK

- **Chosen:** `related_recipes (recipe_one_id, recipe_two_id)` with composite PK and `CHECK (recipe_one_id < recipe_two_id)`. One row per pair, symmetry baked into ordering.
- **Alternatives:** Two rows per pair (A→B and B→A); a single self-FK on each recipe (the shape the now-removed full↔batch pairing used — see DEC-26 / DEC-87).
- **Why it won:** One row per pair, no duplication possible, no self-links (the CHECK prevents `recipe_one_id = recipe_two_id`). Symmetric reads are a UNION on either column.
- **Consequences (+):** DB-enforced invariants. No application-layer symmetry maintenance.
- **Consequences (−):** Queries on either side need a UNION or a view. Less convenient than two-row-per-pair for naive reads.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-11, FEAT-26.

### DEC-28 — Server-side recipe drafts (over localStorage) for cross-device editing

- **Chosen:** `recipe_drafts` table keyed `(user_id, recipe_id)` with `recipe_id NULL` allowed for new-recipe drafts. Editor autosaves on debounce, loads existing draft on open, clears on successful save and on account deletion.
- **Alternatives:** localStorage drafts; no drafts at all.
- **Why it won:** Matches the magic-link cross-device story — start a recipe on the phone, finish on the laptop. localStorage drafts strand work on one device.
- **Consequences (+):** Editing work survives device switches and browser-storage clears.
- **Consequences (−):** Network requests on every debounce — small per-request cost, real volume. Drafts table grows over time; new-recipe drafts with `recipe_id = NULL` can multiply per user (intentional, per the plan's UNIQUE-with-NULL behaviour). Cleanup of stale new-recipe drafts is not implemented; if it becomes a clutter problem, a TTL field is the upgrade path.
- **Revisit when:** Draft table size becomes visible or the autosave traffic shows up as a rate-limit pressure.
- **Cross-refs:** FEAT-11, FEAT-22, FEAT-35.

### DEC-29 — Account deletion as tombstoning, not cascade

- **Chosen:** Account deletion deletes `recipe_ratings` and `recipe_drafts`, NULLs `recipe_comments.userId`, `recipes.addedByUserId`, `meal_plans.createdByUserId`, `meal_plan_slots.chefUserId`, then deletes the user row. All in one transaction.
- **Alternatives:** Hard cascade (delete the user's recipes, comments, attributions); freeze the account (no deletion).
- **Why it won:** This is a shared household dataset. A leaving user shouldn't take their housemate's recipes with them. Tombstoning preserves household-level data integrity at the cost of nullable `addedBy` / `createdBy` / `chefUser` columns — a price the schema already pays.
- **Consequences (+):** Past plans, recipes, comments survive a user departure. Comments render as `[deleted user]`.
- **Consequences (−):** Every user-FK'd column is nullable, which makes "who created this" never a hard authorisation predicate (DEC-17 already accepts this). Account deletion needs to know every user-FK'd table — a new such table must extend the deletion sequence (cross-cutting concern #15). GDPR right-to-erasure of authored content is arguable under this model.
- **Revisit when:** Data-protection requirements change such that right-to-erasure must include authored content.
- **Cross-refs:** FEAT-35; non-goal: "Cascade delete on user account removal".
- **Amended (2026-10-03) by DEC-107.** After the transaction commits, account deletion also deletes the Cloudinary images of the user's import drafts, best effort. Originals already linked to a saved recipe are household data and stay.
- **Amended (2026-12-23).** Deleting a user also removes them from `meal_plan_slot_diners`, through that table's cascade. The user confirmed it: the plan, its slots, dishes, portions and guest counts all stay, which is what this decision protects. The one visible effect is that a slot's headcount, computed from its diners and guests, falls by one in past plans as well as future ones.

### DEC-30 — Lazy-create `shopping_list_items` on first GET

- **Chosen:** `shopping_list_items` rows are created on the first call to `shopping.getForPlan(planId)`, not at plan creation.
- **Alternatives:** Create rows eagerly when slots are populated; recompute and replace on every read.
- **Why it won:** Most plans never reach the shopping stage (drafts, cancelled trips). Eager creation pollutes the table with rows that will never be read.
- **Consequences (+):** Table stays focused on plans that actually generated a list.
- **Consequences (−):** The read becomes a read-and-maybe-write — the `getForPlan` procedure must run inside a transaction (cross-cutting concern #13). Two simultaneous first-reads on the same plan could race; the transaction makes the second one a no-op.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-12, FEAT-36, FEAT-38; cross-cutting concern #13.

### DEC-31 — Shopping list check-state resets on quantity change (vs warn-only)

- **Chosen:** When aggregation finds a line's current total differs from the total recorded at last check, `is_checked` resets to false silently.
- **Alternatives:** Warn the user that a quantity changed but keep the check; no detection at all.
- **Why it won:** Checking a line records the user's commitment to buy a *specific quantity*. If that quantity changes meaningfully, the commitment needs reaffirming. Reset is the unambiguous version of "your plan changed since you checked this."
- **Consequences (+):** The shopping list always reflects the current plan.
- **Consequences (−):** A trivial edit during shopping (a typo correction on a recipe) can re-uncheck lines mid-shop — potentially surprising. Accepted over warn-only.
- **Revisit when:** User feedback indicates the reset surprises rather than helps — at which point warn-with-confirm is the named alternative.
- **Cross-refs:** FEAT-38; non-goal: "Optimistic concurrency control" (LWW is the broader posture).

### DEC-32 — Plant-points computed, never stored

- **Chosen:** Plant-points are computed as `COUNT(DISTINCT ingredient_id) WHERE is_plant = true` at three granularities (recipe, day, plan). No materialised column.
- **Alternatives:** Stored on the recipe; materialised view per plan.
- **Why it won:** A recipe's ingredient set changes; storing a derived count means another invalidation path. At household scale the query is cheap. Day/plan granularity adds serving-variation traversal and base-cook unions; computing on read is simpler than maintaining the materialisation.
- **Consequences (+):** Always current. No invalidation logic.
- **Consequences (−):** Every read does the count. At household scale, irrelevant.
- **Revisit when:** Read volume on plant-points makes the cost visible. Not at household scale.
- **Cross-refs:** FEAT-19 (recipe-level), FEAT-41 (day + plan with traversal); cross-cutting concern #10.

### DEC-33 — Europe/London time hardcoded, centralised in `dateUtils`

- **Chosen:** All "today"-relative logic (plan status filtering, overlap rule, shelf-life) uses Europe/London time, accessed through one date utility module. No per-user timezone.
- **Alternatives:** Per-user timezone column; UTC throughout; server-local time.
- **Why it won:** Both cooks live on Europe/London time. Hardcoding eliminates a class of edge cases (DST around plan boundaries, day-of-week-shifts at 23:30 UTC). Centralising in one module makes a future multi-timezone change a localised refactor rather than a hunt-and-replace.
- **Consequences (+):** All date logic agrees. DST-correct without library-of-the-day debates.
- **Consequences (−):** A user travelling abroad sees "today" as Europe/London "today," which can be the wrong day for plan filtering on a transatlantic flight. Accepted.
- **Revisit when:** Either cook moves abroad, or the app serves households outside the UK.
- **Cross-refs:** FEAT-27, FEAT-34, FEAT-37, FEAT-41; cross-cutting concern #8; non-goal: "Per-user timezone".

---

## Persistence and Server Logic

### DEC-34 — Drizzle transactions for all multi-statement writes

- **Chosen:** Account deletion, plan shrink/extend, plan duplication, recipe save (when method or ingredient list is replaced alongside header fields) all run in Drizzle transactions.
- **Alternatives:** Per-statement writes with compensating actions on failure; explicit advisory locks.
- **Why it won:** Postgres transactions are the simplest correct primitive for "all or nothing" semantics. Drizzle's `db.transaction()` API is straightforward.
- **Consequences (+):** Failure modes are bounded — a partial recipe save can't leave the method updated but the ingredients half-replaced.
- **Consequences (−):** Long-running transactions hold locks. None of the listed operations should be long, but a future inclusion of a slow step (a network call) inside a transaction is a recurring antipattern to watch for.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-20, FEAT-27, FEAT-28, FEAT-29, FEAT-35, FEAT-23.

### DEC-35 — `TRPCError` codes with domain codes attached via `cause`

- **Chosen:** Standard tRPC error codes (`UNAUTHORIZED`, `NOT_FOUND`, `BAD_REQUEST`, `CONFLICT`) carry domain-specific shapes via the `cause` field — e.g. `TRPCError({ code: 'CONFLICT', cause: { code: 'INGREDIENT_IN_USE' } })`. The frontend's tRPC error link maps both into UI states.
- **Alternatives:** Custom error classes thrown across the wire; HTTP status codes only; a single error string convention.
- **Why it won:** tRPC's HTTP-aligned codes are a familiar surface for the client. The `cause` field gives a typed extension point for domain semantics without growing the tRPC code set. The pattern composes — every procedure that needs structured client behaviour follows the same shape.
- **Consequences (+):** UI mapping is one place. Adding a new domain error is additive — extend the `cause` union, extend the mapper.
- **Consequences (−):** The `cause` shape is a convention, not a type-enforced contract — easy to drift. Mitigated by tests at the boundary and by treating the mapper as the single source of truth.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-17 (establishes), FEAT-26, FEAT-28, FEAT-30; cross-cutting concern #11.

### DEC-36 — Last-write-wins on all shared resources

- **Chosen:** No row-version columns, no row-level locks, no optimistic-concurrency tokens. Recipe edits, slot assignments, and shopping-list check-state all use last-write-wins.
- **Alternatives:** Row versioning (`ROWVERSION` / `xmin` checks); optimistic locking with explicit `If-Match`; CRDTs for the offline-able state.
- **Why it won:** Per concrete collision surface — *recipe edits* (two cooks rarely edit the same recipe simultaneously), *slot assignment* (per-slot writes are independent), *shopping-list check-state* (the highest collision surface, especially with the offline queue) — LWW is the cheapest correct-enough answer. The shopping-list case is explicitly accepted as "last device to sync wins for that line item."
- **Consequences (+):** No version columns, no merge logic, no conflict UI.
- **Consequences (−):** A check-state line can flip from checked to unchecked because a partner's offline queue replayed an older state — user-visible weirdness possible. The plan names CRDT-lite as the upgrade path for that surface.
- **Revisit when:** Real-world shopping-list conflicts produce user-visible regressions ("I just checked that"). Synthetic concern alone isn't enough.
- **Cross-refs:** FEAT-31, FEAT-38, FEAT-43; non-goal: "Optimistic concurrency control", "Shopping-list conflict resolution beyond LWW".

### DEC-37 — Single-shop assumption for shelf-life warnings

- **Chosen:** Shelf-life warnings assume shopping happens on plan start date. Flag any ingredient with at least one use past `(planStart + shelfLifeDays)` and surface the latest-needed date.
- **Alternatives:** Multiple shop dates per plan; warn based on each ingredient's actual purchase date.
- **Why it won:** Most weeks the household shops once at the start. Surfacing the latest-needed date lets the cook plan a second shop manually when needed.
- **Consequences (+):** Aggregation is one pass with one anchor date. Warning logic is simple.
- **Consequences (−):** A plan with a planned mid-week top-up shop still warns against the start date. Cook has to read past the warning. Accepted as a v1 limitation.
- **Revisit when:** Top-up shops become routine enough that warnings are noise rather than signal. Implementation path: add `shop_date` field to plans (the plan already names this).
- **Cross-refs:** FEAT-37; non-goal: "Multi-shop shelf-life planning".

### DEC-38 — Plan date-overlap rule with past-plan exemption

- **Chosen:** New plans cannot overlap with non-deleted plans whose `endDate >= today`. Past plans are not considered.
- **Alternatives:** No overlap rule; overlap allowed with explicit confirmation; overlap rejected against any plan ever.
- **Why it won:** Two simultaneous active plans in the household are almost always a mistake. Past plans are historical and shouldn't constrain new ones — re-planning the same dates from a year ago is a legitimate operation.
- **Consequences (+):** Prevents the most common user error. Past plans remain accessible for reference and duplication.
- **Consequences (−):** "Today" depends on the timezone constant (DEC-33). The rule needs explicit test cases at the boundary (a plan ending today should not block a new plan starting today, depending on semantics — the plan tests both directions).
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-27, FEAT-28.

### DEC-39 — Soft warning (non-blocking) for serving-variation slots with no upstream base supply

- **Chosen:** When a serving-variation meal has no base supply earlier in the plan or in the same slot, the planner shows a warning but doesn't block save.
- **Alternatives:** Hard block on save; no warning.
- **Why it won:** The cook may have base supply from a previous plan, a freezer stash, or an intent to cook outside the plan model. Blocking save would force workarounds (a "fake" base cook to silence the warning) that pollute the data.
- **Consequences (+):** User retains autonomy. The model doesn't pretend to know about freezer contents.
- **Consequences (−):** It is possible to plan a serving-variation meal with literally no base supply anywhere and have the shopping list silently underprovision. The cook is presumed to know.
- **Revisit when:** Real cooking shows underprovisioning becoming a recurring failure mode.
- **Cross-refs:** FEAT-32.

### DEC-40 — Migrations run via Fly `release_command` on deploy to `main`

- **Chosen:** GitHub Actions deploy workflow runs `flyctl deploy`; the `release_command` is configured in `fly.toml` (there is no `flyctl deploy --release-command` CLI flag) and runs `node /app/migrate.js && node /app/seed-reference.js` — a bundled drizzle-orm programmatic migrator (no `drizzle-kit` in the runtime image, DEC-61) followed by the reference-data seed. Both execute before the new release accepts traffic.
- **Reference seed step:** `seed-reference.js` (a third esbuild entrypoint, copied into the runtime image alongside `migrate.js`) runs `runReferenceSeeds` → `seedReference`, populating the global lookup tables (`units_of_measurement`, `preparation_types`, `ingredient_categories`, `meal_occasions`). These have no edit UI, so the release command is how they reach prod. The step is idempotent (`INSERT … ON CONFLICT (name) DO NOTHING`) and purely additive — it never updates or deletes rows, in the reference tables or any other table, so existing prod data is retained. `&&` ordering means it runs only if migration succeeds. Single source of truth stays in `backend/src/db/seeds/reference.ts`; new values are added there and seed on the next deploy. Note the trade-off: because it only inserts *missing* names, it cannot rename or remove an existing reference value — that needs a deliberate data migration. The household row is **not** seeded here (it predates this and lives in `runSeeds`, not `runReferenceSeeds`).
- **Alternatives:** Run migrations inside the app on startup; run them as a separate manual step.
- **Why it won:** `release_command` is the Fly idiom for "do this before traffic shifts" — fails-fast if the migration fails. Running on startup races between machines; running manually is error-prone.
- **Consequences (+):** A failing migration aborts the deploy before the new code accepts traffic. Bad migrations don't half-apply on rolling machines.
- **Consequences (−):** Migrations run against production directly — see DEC-65 (no staging). A migration that takes a long lock can stall deploys. Migration rollback is by code revert + new migration, not by re-running an "undo" — standard but worth knowing.
- **Revisit when:** Migration mistakes become a real cost — at which point a staging environment (DEC-65) is the named upgrade.
- **Cross-refs:** FEAT-49; non-goal: "Staging environment".

---

## Security

### DEC-41 — Magic-link authentication only; no passwords

> **Superseded in part by DEC-114.** Passwordless email sign-in stands, but the
> email now carries an 8-digit code typed into the app rather than a link.
> Retained for history.

- **Chosen:** Better Auth's magic-link provider via Resend. 10-minute link expiry. Cross-device delivery (request on phone, click on laptop) and same-device both supported. No password fields anywhere in the app.
- **Alternatives:** Email + password; OAuth providers; password + magic-link both.
- **Why it won:** Passwordless removes credential management entirely — no hashing, no reset flow, no breach surface, no password-strength UX. Matches the cross-device story for the recipe-editor autosave.
- **Consequences (+):** Smallest possible auth surface. No password-storage liability.
- **Consequences (−):** Total dependency on email deliverability. If Resend's deliverability degrades, sign-in is broken — no fallback path. Magic links require an email client to be reachable; offline-first sign-in is impossible. Phishing surface shifts to email-spoofing of the magic-link sender.
- **Revisit when:** Resend deliverability degrades persistently *and* Postmark migration also fails. At that point, password fallback becomes a recovery mechanism, not a primary path.
- **Cross-refs:** FEAT-13, FEAT-14, FEAT-15; non-goal: "Password authentication".

### DEC-42 — Better Auth (over Lucia or roll-your-own)

- **Chosen:** Better Auth with its Drizzle adapter, magic-link provider, and session helpers. Better Auth owns `users`, `sessions`, `accounts`, `verifications`; domain code references `user_id` directly.
- **Alternatives:** Lucia (more mature, less batteries-included); roll-your-own session table.
- **Why it won:** Magic-link provider + Drizzle adapter + session helpers out of the box. Saves several days of work that would otherwise have to ship before Phase 2 testing. Acknowledged risk: young library (initial release 2024).
- **Consequences (+):** Auth is a small surface to wire up.
- **Consequences (−):** Young library, smaller community, less battle-tested than Lucia. Mitigation: Better Auth owns a small, well-scoped table set; the rest of the app references `user_id` directly with no other coupling. Migration to Lucia or roll-your-own is bounded.
- **Revisit when:** Better Auth becomes unmaintained, suffers an unresolved security issue, or breaks its API in a way costlier to follow than to leave. Migration path: replace the auth router and session-reading code; the user table can stay structurally similar.
- **Cross-refs:** FEAT-10, FEAT-14; cross-cutting concern #17; non-goal: "Better Auth migration path".

### DEC-43 — Session cookies: HttpOnly, SameSite=lax, CSRF token validation

- **Chosen:** Better Auth's default session cookie posture — `HttpOnly`, `Secure`, `SameSite=lax`. CSRF token validation enabled on state-changing requests.
- **Alternatives:** Bearer tokens in `Authorization` header; `SameSite=strict`; no CSRF tokens (relying on SameSite alone).
- **Why it won:** HttpOnly cookies are unreachable from JavaScript — eliminates token-exfiltration via XSS as an attack on session theft. SameSite=lax allows top-level GETs (originally the magic-link click; sign-in is now a same-origin code entry, DEC-114) while blocking cross-site POSTs. CSRF tokens cover the residual gap for browsers that don't enforce SameSite consistently.
- **Consequences (+):** Defense in depth on session theft.
- **Consequences (−):** Same-origin assumption is load-bearing (DEC-44). Browser cookie quirks can occasionally surprise (Safari ITP, third-party cookie deprecation drift).
- **Revisit when:** Browser cookie policy shifts make the current posture unworkable.
- **Cross-refs:** FEAT-14.

### DEC-44 — CORS in dev only; production is same-origin via `@fastify/static`

- **Chosen:** `@fastify/cors` configured for the Vite dev origin in development. In production the frontend is served by the same Fastify process via `@fastify/static`, so CORS plays no role.
- **Alternatives:** CORS enabled in prod against a separate frontend domain.
- **Why it won:** Same-origin in prod eliminates the cross-site cookie dance. Session cookies work without `SameSite=none` and `Secure` workarounds. CORS surface area exists only on the developer's machine.
- **Consequences (+):** Simpler cookie/security model in prod. No preflight overhead.
- **Consequences (−):** Splitting the frontend onto a CDN or a separate hostname later is a non-trivial change. The frontend cannot easily be hosted independently. Vite's `server.proxy` reproduces same-origin in dev — works well but adds one config surface.
- **Revisit when:** Splitting the frontend hosting becomes desirable (it should not at this scale).
- **Cross-refs:** FEAT-03, FEAT-05, FEAT-04 (Vite proxy).

### DEC-45 — Rate limits sized for household traffic

- **Chosen:** `@fastify/rate-limit` configured: 100 req/min per IP for unauthenticated routes, 300 req/min per session for authenticated, 5 magic-link requests per email per hour (now 5 code sends and up to 50 code entries per email per hour, DEC-114).
- **Alternatives:** Higher limits ("won't ever hit"); lower limits (tighter abuse resistance); per-procedure custom limits.
- **Why it won:** Nobody legitimate hits 300 req/min from a single session, but the planner with optimistic updates can fire bursts of slot-assignment mutations during bulk planning — 300/min keeps that comfortable. The tighter magic-link-per-email rate is specifically the email-spam abuse vector.
- **Consequences (+):** Smaller abuse surface. Magic-link spam from a single email address is bounded.
- **Consequences (−):** Genuine bursts (importing a large recipe list, scripted backfills) hit the limit. Per-IP limits hurt households behind a shared NAT — academic at two-user scale.
- **Revisit when:** Cloudflare's edge sees patterns suggesting limits are wrong in either direction. Bulk-edit features would also force a revisit.
- **Cross-refs:** FEAT-46.

### DEC-46 — Explicit CSP policy

- **Chosen:** CSP configured explicitly via `@fastify/helmet`: `img-src` includes `res.cloudinary.com` and `data:`; `connect-src` includes `api.cloudinary.com` (direct browser upload target, DEC-50) and Sentry's browser ingest; `script-src` is `'self'` plus a single sha256 hash for the pre-paint theme-guard inline script (no `'unsafe-inline'`); `style-src` allows `'self'` plus `'unsafe-inline'` for shadcn/Radix inline styles; everything else defaults to `'self'`.
- **Alternatives:** Helmet's defaults; no CSP; report-only mode.
- **Why it won:** Explicit allow-list is the strong-default. The dependencies that need cross-origin (Cloudinary, Sentry) are few and named.
- **Consequences (+):** Tight XSS containment. Any new cross-origin dependency is a deliberate policy edit.
- **Consequences (−):** Adding a third-party (analytics, a CMS, a chat widget) requires a CSP edit before it works in prod — easy to miss in dev where Vite serves with different headers. Inline styles needed by some shadcn components require `unsafe-inline` for `style-src` or a hash/nonce strategy — the plan accepts the minimum needed; if that turns out to be `unsafe-inline`, a hash/nonce upgrade is the harder path.
- **Note (2026-07-05):** The "easy to miss in dev" hazard bit us. The recipe image upload POSTs to `api.cloudinary.com` (a `connect-src` target, distinct from the `res.cloudinary.com` display host already in `img-src`), but `connect-src` never listed it. Worked in dev (Vite serves without the CSP) and failed prod-only with `Failed to fetch`. Fixed by adding `https://api.cloudinary.com` to `connect-src`; `security.test.ts` now asserts its presence.
- **Note (2026-07-05):** Same dev/prod asymmetry surfaced the pre-paint theme-guard inline script in `frontend/index.html` being blocked by strict `script-src 'self'` (a latent issue since the theme feature shipped — non-fatal, only symptom is a possible dark-mode flash). Kept `script-src` strict per this DEC (no `'unsafe-inline'`) and allowed the one known script by its sha256 hash instead. Hash is pinned by a `security.test.ts` guard that derives it from the source file, so an edit to the script (or a formatter reflow of the HTML) that isn't matched by a hash update fails the build rather than silently regressing in prod. Vite does not currently minify inline HTML scripts, so source bytes == served bytes.
- **Revisit when:** Adding a new cross-origin source; tightening `style-src` away from `unsafe-inline` if currently permitted; the theme-guard script changes (update the hash — the guard test will tell you).
- **Cross-refs:** FEAT-48, DEC-50.

### DEC-47 — `@fastify/helmet` for security headers

- **Chosen:** `@fastify/helmet` configured with HSTS, X-Frame-Options, secure-cookie flags, plus the explicit CSP from DEC-46.
- **Alternatives:** Custom header middleware; no headers.
- **Why it won:** A vetted set of secure defaults with one plugin. Cheaper than writing them by hand and getting one wrong.
- **Consequences (+):** Standard security headers without per-route ceremony.
- **Consequences (−):** Helmet's defaults must be reviewed when upgrading the plugin — a major version can change defaults.
- **Revisit when:** Helmet major version upgrade.
- **Cross-refs:** FEAT-03, FEAT-48.

### DEC-48 — Fastify pre-handler hook enforces auth outside `/api/auth/*`

- **Chosen:** A single pre-handler hook rejects requests without a valid session cookie unless the path is under `/api/auth/*`. Auth context is attached to tRPC's per-request context.
- **Alternatives:** Per-procedure auth checks; tRPC middleware only.
- **Why it won:** A single gate catches every route — no procedure can forget. tRPC middleware is layered on top for finer checks but doesn't replace the gate.
- **Consequences (+):** Default-deny posture. A new procedure is authenticated by default.
- **Consequences (−):** Any future public-readable surface (a shared recipe link, a public health endpoint beyond `/api/health`) requires an explicit allow-list edit at the hook.
- **Revisit when:** A public-readable surface is needed.
- **Cross-refs:** FEAT-14, FEAT-47 (`/api/health` is unauthenticated by Fly's requirement).

### DEC-49 — All user-generated text rendered as plain text; no markdown, no HTML

- **Chosen:** Recipe names, descriptions, method steps, and comments are stored as plain text and rendered through React's default text-content escaping. `dangerouslySetInnerHTML` is not used anywhere.
- **Alternatives:** Markdown with a sanitiser (DOMPurify, sanitize-html); a rich-text editor (TipTap, Slate); plain text but allow newlines only.
- **Why it won:** Plain text + React escaping eliminates XSS from user-generated content as a class of bug — no sanitiser dependency to keep current, no CSP carve-outs, no render-parity bugs between surfaces. The aesthetic gain of rich text is minimal at household scale.
- **Consequences (+):** Hardest part of XSS hardening solved by not opting in. CSP can stay tight.
- **Consequences (−):** Method steps cannot use bold/italic for emphasis. Two cooks negotiate that verbally.
- **Revisit when:** Method steps become structurally hard to parse without emphasis. The two-cook scope makes this unlikely.
- **Cross-refs:** FEAT-21 (editor), FEAT-25 (comments); non-goal: "Rich text in user-generated content".

### DEC-50 — Direct browser → Cloudinary upload with signed credentials

- **Chosen:** A tRPC procedure issues signed Cloudinary upload credentials with constraints (`allowed_formats: ['jpg','jpeg','png','webp']`, `max_file_size: 5 MB`, fixed transformation preset). The browser uploads directly to Cloudinary. The returned URL is stored on the recipe via a standard update procedure. The backend never proxies binary data.
- **Alternatives:** Upload to the backend, validate, forward to Cloudinary; upload to S3/R2 instead; client-side direct upload without signed credentials (insecure).
- **Why it won:** Constraints baked into the signing parameters mean Cloudinary enforces them — the backend never sees megabyte-scale request bodies. The Fly machine's memory budget and request lifetime stay reserved for typed RPC.
- **Consequences (+):** API path stays small-payload. Cloudinary handles format conversion and resizing.
- **Consequences (−):** Cloudinary vendor lock-in for media — moving to a different host means re-uploading every asset and updating every URL. Orphaned uploads (signed credential issued, recipe never saved) accumulate; no cleanup job in v1.
- **Revisit when:** Cloudinary's signed-upload model changes such that constraints can't be enforced at signing; or storage cost / asset clutter becomes visible.
- **Cross-refs:** FEAT-18, FEAT-21; non-goal: "Backend proxying of image uploads", "Cloudinary orphan cleanup job".
- **Amended (2026-10-03) by DEC-107.** A second signed preset uploads Recipe Import images to `loftys-larder/imports`, allowing HEIC with its own size limit. The backend deletes a discarded import's images with a signed destroy call. Image bytes still never pass through Fastify, and there's still no orphan cleanup job.
- **Amended (2026-10-05) by DEC-111.** A third signed credential uploads PDF Documents to `loftys-larder/imports` (pdf only, 10 MB, no transformation), and the account allows PDF delivery so the provider can fetch them. File bytes still never pass through Fastify. A saved web page's pruned markup does, as JSON text the browser prepared, under the 1 MiB body limit, like pasted text.

---

## UI

### DEC-51 — Tailwind + shadcn/ui

- **Chosen:** Tailwind CSS for utility-first styling. shadcn/ui as copy-paste primitive components owned in the codebase. Dark-mode handled by Tailwind's `dark:` variant.
- **Alternatives:** CSS Modules, styled-components, Emotion, MUI, Mantine.
- **Why it won:** Utility-first scales well with component reuse. shadcn/ui components live in the codebase rather than as an external dependency — patching is a normal edit, not a vendor PR. Dark mode is supported out of the box.
- **Consequences (+):** No styled-components runtime cost. Components are owned outright. Dark mode is mostly free.
- **Consequences (−):** Tailwind classes in JSX get long; readability degrades on complex components without abstraction. shadcn updates are manual — pulling improvements from upstream requires diffing.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-04, FEAT-16 (theme), every UI feature.

### DEC-52 — Click-to-assign slot interaction (over drag-and-drop)

- **Chosen:** Tap a recipe in the sidebar to select it; tap an empty slot to assign. Assigned slots are tappable to edit, change, or clear. Same gesture works for touch, mouse, and keyboard.
- **Alternatives:** Drag-and-drop with library (dnd-kit, react-dnd); both DnD and click.
- **Why it won:** Primary use is one-handed on a phone in a kitchen. Click-to-assign is faster for bulk planning, works identically across input modalities, and satisfies WCAG 2.1 AA without dedicated DnD a11y machinery (key bindings, screen-reader announcements). DnD on mobile is fiddly.
- **Consequences (+):** Same code path across input modalities. Accessibility comes for free.
- **Consequences (−):** Desktop power users may prefer DnD on first encounter. The two-step interaction (select, then place) is slightly less direct than dragging.
- **Revisit when:** Usability testing shows the interaction confuses or slows users in practice. Desktop-power-user feedback alone is not a sufficient trigger.
- **Cross-refs:** FEAT-31; non-goal: "Drag-and-drop slot assignment".
- **Scope narrowed by DEC-84** — DnD added as an additive affordance alongside click-to-assign (FEAT-40). Bank → slot drag is `lg+` only (the bank itself is hidden below `lg` per DEC-85). Slot ↔ slot drag (move / swap) is enabled at every viewport via a 200 ms touch-sensor delay so a tap still opens the editor. Click-to-assign remains intact wherever the bank is mounted; the phone "one-handed in a kitchen" rationale is preserved because reordering meals is a touch-and-hold gesture, not a freeform drag-while-stirring. DEC-84 documents the user-level override and the per-surface behaviour.

### DEC-53 — Phone-first responsive design

- **Chosen:** Responsive across mobile, tablet, desktop, with the planner and shopping list designed for one-handed kitchen use first. Desktop is a derived view.
- **Alternatives:** Desktop-first with mobile adaptations; separate mobile app.
- **Why it won:** Real-use context is the kitchen — both meal planning (often on the sofa with a phone) and shopping (in the supermarket with a phone). Designing desktop-first would invert the constraint hierarchy.
- **Consequences (+):** The hardest layout (small screen, one thumb) drives design; desktop falls out.
- **Consequences (−):** Desktop power features (keyboard shortcuts, dense displays) get less attention. The recipe editor on a small screen is constrained.
- **Revisit when:** Desktop usage becomes the dominant pattern. Unlikely.
- **Cross-refs:** FEAT-31, FEAT-39, FEAT-21.

### DEC-54 — Theme preference (system / light / dark) persisted per-user in DB

- **Chosen:** `users.theme_preference enum('system','light','dark') DEFAULT 'system'`. `ThemeProvider` reads from the session profile; toggle in settings.
- **Alternatives:** localStorage; cookie; no persistence beyond the session.
- **Why it won:** Persisted per-user follows the user across devices and browsers — consistent with the magic-link cross-device story.
- **Consequences (+):** Theme follows the user, not the device. One source of truth.
- **Consequences (−):** A theme change is an authenticated DB write — heavier than localStorage. Unauthenticated initial render falls back to `system`, which can cause a brief flash if the user prefers `light` against a dark OS.
- **Revisit when:** Initial-render flash becomes a complaint.
- **Cross-refs:** FEAT-10 (column), FEAT-16 (ThemeProvider + settings).

### DEC-55 — WCAG 2.1 AA, spot-checked via `axe-core` in Playwright

- **Chosen:** AA conformance on primary flows, validated via `axe-core` in Playwright against both light and dark themes. Not AAA. Not a full manual audit. Not screen-reader-tested across every component.
- **Alternatives:** AAA conformance; full manual audit; no a11y target.
- **Why it won:** AA is the floor for "anyone using assistive tech can use the app." AAA materially constrains design choices (contrast ratios, language requirements) for marginal gain on a two-user app. Full manual audit is professional-services money.
- **Consequences (+):** Keyboard navigation, contrast, focus management are non-negotiable and enforced automatically. Catches regressions in CI.
- **Consequences (−):** `axe-core` catches a subset of real a11y issues; some screen-reader-specific bugs slip through. Not a substitute for testing with assistive tech if the app's audience expands.
- **Revisit when:** App is made publicly accessible to users with disabilities at any scale.
- **Cross-refs:** FEAT-54.

---

## Testing

### DEC-56 — Vitest + Testcontainers for backend integration tests

- **Chosen:** Vitest with Testcontainers spinning up ephemeral Postgres for backend integration tests. Tests run against the actual SQL Drizzle emits, FK constraints, seed data, and the tRPC procedure surface (including auth context).
- **Alternatives:** Mocked DB layer; SQLite in-memory; a shared dev DB reset between tests.
- **Why it won:** Mocking the DB misses constraint behaviour, query bugs, and the actual SQL Drizzle generates. Testcontainers gives a real Postgres per test run — slow per-run but trustworthy. Particularly important without a staging environment (DEC-65), where Testcontainers tests are the only pre-prod check on migration SQL.
- **Consequences (+):** Tests catch FK violations, CHECK failures, trigger behaviour, and Drizzle-emitted SQL bugs.
- **Consequences (−):** Slower per-run than mocks (container boot + migration apply). Requires Docker on the CI runner.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-02, FEAT-07, every backend procedure feature.

### DEC-57 — React Testing Library for component-level frontend tests

- **Chosen:** RTL focused on conditional rendering — own vs. others' comments, soft-delete states, slot type variants, batch-cook vs single-recipe card rendering, theme rendering.
- **Alternatives:** Enzyme (legacy); test only via Playwright; no component tests.
- **Why it won:** RTL exercises components the way a user does. The named surfaces (conditional rendering, theme) are component-level concerns; pushing them to Playwright would over-load the E2E suite.
- **Consequences (+):** Fast feedback on UI logic. Catches regressions before E2E.
- **Consequences (−):** Cannot exercise real network or storage. Real-DOM details (focus order, animations) can drift from tests.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-21, FEAT-31, FEAT-32, FEAT-16, FEAT-25.

### DEC-58 — Playwright E2E for critical paths with `storageState` auth reuse

- **Chosen:** Playwright covers sign-in via magic link, create recipe, plan a week including a batch-cook slot, generate shopping list, check off items. Auth reused across tests via `storageState` to bypass magic-link redemption.
- **Alternatives:** Cypress; Selenium; no E2E.
- **Why it won:** Playwright's `storageState` makes auth reuse trivial — without it, every test pays the magic-link round trip. Cross-browser support is a free benefit. Critical-path coverage at this layer protects the integration points the unit tests cannot.
- **Consequences (+):** Confidence that the full stack works end-to-end before deploys.
- **Consequences (−):** Slow to run. Flaky tests have outsize cost. Magic-link bypass via `storageState` means the auth flow itself is only exercised once (in the seed test).
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-53.

### DEC-59 — Coverage is not a target; behaviour-focused tests on high-value surfaces

- **Chosen:** No `--coverage` threshold enforced. Tests concentrate on aggregation math (including base-cook contributions and no-double-count for serving-variation meals), plant-points traversal, shelf-life warnings, and date-overlap / date-edit migrations.
- **Alternatives:** Coverage threshold (75%, 80%, 90%); branch coverage requirement.
- **Why it won:** Coverage as a metric rewards uniform test density regardless of risk profile. The plan names the high-value surfaces explicitly; pushing coverage past those creates ceremonial tests that slow iteration without finding bugs.
- **Consequences (+):** Tests where they earn their keep. No ceremonial coverage for trivial code.
- **Consequences (−):** A code path with no test can slip past — relies on judgment about which paths matter. Regressions in low-coverage areas are possible.
- **Revisit when:** A real regression sneaks through in a code path that "should have had a test." The question then is whether to test that one path, not to globally lift coverage.
- **Cross-refs:** FEAT-07 (CI), every test-containing feature.

---

## Deployment

### DEC-60 — Single Fly.io app serves both API and frontend same-origin

- **Chosen:** One Fly app. Production image is multi-stage: stage 1 builds the frontend (`vite build`); stage 2 builds the backend via `esbuild`; the final image runs Fastify with `@fastify/static` serving `dist/` at the root and the API at `/api/*`.
- **Alternatives:** Separate frontend hosting (Vercel, Netlify, Cloudflare Pages) + Fly for the API; one Fly app per workspace.
- **Why it won:** Same-origin in production removes the cross-site cookie dance. One deploy artifact, one rollback target, one log stream, one bill. The frontend bundle is small enough that Fastify static serving is not a bottleneck — and Cloudflare in front (DEC-72) handles cache.
- **Consequences (+):** Cookies just work. One thing to deploy and roll back.
- **Consequences (−):** The Fly machine serves static assets — a misuse of compute compared to a dedicated CDN, but compute is cheap at this scale. A frontend change requires a full backend deploy.
- **Revisit when:** Static-asset bandwidth becomes a meaningful cost, or the frontend's build time slows the deploy unacceptably.
- **Cross-refs:** FEAT-05, FEAT-06; non-goal (implicit): separate hosting per workspace.

### DEC-61 — esbuild bundle in production, `tsx` in dev

- **Chosen:** Production backend is a single bundled JS file via `esbuild`. Local dev runs `tsx` directly on the TS sources.
- **Alternatives:** `tsx` in prod; `tsc` emit + Node; `swc` bundle.
- **Why it won:** A single bundle starts faster than `tsx` (no on-the-fly compilation per request) — important under auto-stop where every cold-start pays compile cost. `esbuild` is fast enough that the build step is trivial. `tsx` in dev keeps the inner loop snappy.
- **Consequences (+):** Fast prod startup. Small image. Different toolchain in dev/prod is conventional and well-understood.
- **Consequences (−):** Two toolchains means one more thing to keep working. `esbuild` doesn't do type-checking; `pnpm typecheck` is the separate gate.
- **Revisit when:** Bundle quirks (a dependency that doesn't bundle cleanly) make `tsx` cheaper. Unlikely for typical Node deps.
- **Cross-refs:** FEAT-05.

### DEC-62 — Multi-stage Dockerfile

- **Chosen:** Stage 1 builds the frontend; stage 2 builds the backend bundle; the final image carries only the runtime essentials.
- **Alternatives:** Single-stage Dockerfile; separate Docker images per workspace.
- **Why it won:** Final image stays small — no build toolchain in production. Standard Docker pattern.
- **Consequences (+):** Smaller image, smaller attack surface, faster pull.
- **Consequences (−):** Slightly more complex Dockerfile. Layer caching needs attention to avoid rebuild churn.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-05.

### DEC-63 — Single Fly region (`lhr`); Postgres co-located

- **Chosen:** One Fly region (`lhr`), Fly Postgres in the same region attached via `flyctl postgres attach`. Private-network connection.
- **Alternatives:** Multi-region with replication; a different single region.
- **Why it won:** Both cooks are in the UK. `lhr` is the lowest-latency region for the household. Multi-region adds replication topology, eventual-consistency reasoning, and meaningful cost for zero latency benefit.
- **Consequences (+):** Lowest latency for the intended users. Private network removes a public-internet hop. Cheapest sensible deploy.
- **Consequences (−):** A regional Fly outage takes the app down entirely — no warm failover. Mitigation: Fly snapshots + R2 dump (DEC-73) for restore, not for HA.
- **Revisit when:** The user base ever leaves the UK.
- **Cross-refs:** FEAT-05, FEAT-06, FEAT-09; non-goal (implicit): multi-region deployment.

### DEC-64 — Auto-stop enabled; 3-second cold-start budget; reconsider always-on if exceeded

- **Chosen:** Fly auto-stop enabled — the machine sleeps when idle and wakes on first request. Cold-start time measured in Phase 6. If it exceeds 3 seconds, reconsider always-on (~$5/month).
- **Alternatives:** Always-on from day one; auto-stop without a budget.
- **Why it won:** Single-region two-user app is idle 23 hours/day. Auto-stop means compute is paid only when used. Three seconds is roughly the threshold at which "did it load?" becomes "did I tap right?" — beyond that, the household-level UX cost is real.
- **Consequences (+):** Minimal hosting cost.
- **Consequences (−):** First request after idle pays cold-start latency. Lock interactions with pool size (DEC-71) and machine class — more connections = longer first-request — covered in cross-cutting concern #18.
- **Revisit when:** Phase 6 measurement shows >3s. Also revisit if the household notices lag in practice; measured budgets and lived experience aren't always aligned.
- **Measured (2026-06-24, FEAT-52):** cold-start TTFB **3.03 s** against `loftys-larder-prod.fly.dev` (Fly-direct), warm ~50 ms. At budget — auto-stop retained, `min_machines_running = 0` unchanged. Full numbers and revisit triggers in `docs/measurements.md`.
- **Cross-refs:** FEAT-05, FEAT-52; cross-cutting concern #18; non-goal: "Always-on vs. auto-stop".

### DEC-65 — No staging environment

- **Chosen:** Migrations and code ship straight to production via `release_command` on push to `main`. Mitigation is Testcontainers integration tests (DEC-56) covering actual SQL Drizzle emits, plus rehearsed restore drills (DEC-73 / FEAT-51).
- **Alternatives:** Full staging environment (separate Fly app + Postgres); production-shadow / canary deploys.
- **Why it won:** Staging doubles infra cost and operational surface (drift, seeding, secret rotation across two environments). For a household-scale app, the Testcontainers + restore-drill posture is a credible substitute.
- **Consequences (+):** Half the infrastructure. No drift between staging and prod.
- **Consequences (−):** Migration mistakes go straight to prod data. A bad migration that passes tests but loses data in production is the named failure mode. Restore drill is rehearsed; recovery is not zero-time.
- **Revisit when:** Migration mistakes against prod become a real cost — even one production data-loss incident is a sufficient trigger.
- **Cross-refs:** FEAT-49, FEAT-51, FEAT-50; non-goal: "Staging environment".

### DEC-66 — GitHub Actions for CI/CD

- **Chosen:** GitHub Actions for lint / typecheck / test on push, and deploy on push to `main` via `flyctl`. Nightly scheduled workflow for `pg_dump → R2`.
- **Alternatives:** CircleCI, GitLab CI, Jenkins, BuildKite.
- **Why it won:** Sufficient at this scale. Free tier covers the workflow. `flyctl` integrates trivially.
- **Consequences (+):** One vendor for source control and CI. Cheap.
- **Consequences (−):** GitHub Actions outages stop deploys. Action-marketplace dependencies (e.g. for setting up flyctl) introduce supply-chain risk.
- **Revisit when:** GitHub Actions limits become binding or pricing changes shift the calculus.
- **Cross-refs:** FEAT-07, FEAT-49, FEAT-50.

### DEC-67 — Vite `server.proxy` for dev same-origin

- **Chosen:** Local dev runs Fastify and Vite as separate processes. Vite's `server.proxy` forwards `/api/*` to Fastify, reproducing prod same-origin behaviour without an extra proxy layer.
- **Alternatives:** Run a real reverse proxy locally (Caddy, Nginx); ship dev with CORS open.
- **Why it won:** Built into Vite, no extra moving parts. Same-origin in dev means cookies behave the same way as in prod.
- **Consequences (+):** Dev mirrors prod cookie behaviour. No CORS surprises crossing into prod.
- **Consequences (−):** WebSocket / HMR routing through the proxy occasionally hiccups; rarely an issue in practice.
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-04.

### DEC-68 — Cloudinary for media (vendor lock-in accepted)

- **Chosen:** Cloudinary for image storage, transforms, and CDN delivery. Direct browser uploads via signed credentials (DEC-50).
- **Alternatives:** S3 + CloudFront, Cloudflare R2 + Workers + image-transform, self-hosted.
- **Why it won:** Cloudinary handles upload, format conversion, resizing, and CDN delivery in one. Free tier covers household-scale traffic. The alternatives require either glue code (R2 + transform worker) or a self-hosted pipeline.
- **Consequences (+):** Image pipeline is one provider away.
- **Consequences (−):** Vendor lock-in for media — moving away means re-uploading every asset and updating every URL. URLs are Cloudinary-shaped; `image_url` is stored as-is.
- **Revisit when:** Cloudinary pricing / policy changes; or the signed-upload model changes such that constraints can't be enforced at signing.
- **Cross-refs:** FEAT-18, FEAT-21; non-goal: "Backend proxying of image uploads".

### DEC-69 — Resend for transactional email; Postmark as documented fallback

- **Chosen:** Resend for magic-link delivery. Domain verified with Resend; SPF, DKIM, DMARC configured. Postmark named in the plan as the conservative migration path if deliverability degrades.
- **Alternatives:** Postmark from day one; SendGrid; Amazon SES; self-hosted SMTP.
- **Why it won:** Good developer experience, easy domain verification, fits Better Auth's provider abstraction. Postmark is the proven-deliverability fallback at higher cost.
- **Consequences (+):** Magic-link UX hinges on this — Resend's deliverability has been good across the threshold of email-anti-abuse machinery.
- **Consequences (−):** If Resend deliverability degrades, sign-in is broken. The fallback requires a configuration change and a new domain verification with Postmark — bounded but not instant.
- **Revisit when:** Resend deliverability issues affect magic-link receipt. Status-page monitoring is the early-warning system.
- **Cross-refs:** FEAT-13, FEAT-14; non-goal: "Email-provider fallback".

---

## Infrastructure

### DEC-70 — Fly Postgres (managed, in-region, private network)

- **Chosen:** A Fly Postgres cluster in `lhr`, attached via `flyctl postgres attach`. Private-network connection — no public-internet hop.
- **Alternatives:** Self-managed Postgres on a Fly machine; Supabase; Neon; RDS.
- **Why it won:** Managed by Fly within the same private network. No DBA work. Snapshot management is built in.
- **Consequences (+):** No public DB endpoint. Snapshots automated.
- **Consequences (−):** Fly Postgres is less feature-rich than e.g. RDS (no read replicas easily, no point-in-time recovery beyond snapshots). Single point of failure within the region.
- **Revisit when:** Fly Postgres feature gaps become binding (PITR, read replicas).
- **Cross-refs:** FEAT-06, FEAT-09.

### DEC-71 — `pg-pool` size committed once in Phase 1 (estimated, not measured at FEAT-08)

- **Chosen:** A static `pg-pool` size in the 5–10 range, committed once in Phase 1 ahead of FEAT-09. **10** picked at FEAT-08 (see `docs/measurements.md`). The original plan was a synthetic-load measurement on the deployed app, but `health.ping` doesn't touch the DB yet — the only measurement available right now is the Node baseline, not the real `pg-pool` allocation under traffic. The estimate stands until a revisit trigger fires.
- **Alternatives:** Dynamic pool sizing; library defaults; guess (with no documented reasoning); run the synthetic load anyway, against the Node baseline.
- **Why it won:** Dynamic pool sizing introduces tuning surface and observability needs for a workload whose ceiling is two concurrent users. Static is correct-enough. Skipping the load run at FEAT-08 trades empirical confidence at the Node baseline (low information) for a measurement window opening up at FEAT-09 (high information, real DB load).
- **Consequences (+):** Predictable connection behaviour. No autotuning complexity. FEAT-09 unblocked without a measurement run that would mostly confirm headroom the runtime image footprint already implies.
- **Consequences (−):** Estimate, not measurement — load behaviour under genuine concurrency is unverified. Locked-in until a Phase 6 (or FEAT-09 traffic) signal reveals problems. Interacts with cold-start (more eagerly-allocated connections = longer first-request) and machine class changes (cross-cutting concern #18).
- **Revisit when:** Memory pressure or connection-exhaustion errors appear in Phase 6 observability. Also if Fly machine class is upgraded. FEAT-08-specific addendum (per `docs/measurements.md`): FEAT-09 ships, real traffic exercises `pg-pool`, and either peak RSS sits >70% of the machine's memory ceiling on the Fly dashboard, or `pg-pool` queue depth stays >0 in the logs.
- **Cross-refs:** FEAT-08, FEAT-09, FEAT-52; cross-cutting concern #18; `docs/measurements.md`.
- **Amended (2026-11-29) — measured; pool size 10 → 4.** Postgres on its 256 MB machine was OOM-killed while one person edited the planner. One planner load is an 18-procedure tRPC batch that runs in parallel and filled the pool to 10, against the estimate's 4–8 in flight across the whole household. Each connection costs about 2.2 MB of private Postgres memory (median; 5.8 MB the largest seen), and a running query needs a rough budget of 4 MB of working memory (`work_mem`, more for hash steps). With both app machines awake (both served requests at the crash), 10 per machine comes to 124–196 MB against about 77 MB free; 4 comes to 50–78 MB, which fits at the median and reaches the limit in the worst case. 4 is below this decision's original 5–10 range: that range assumed 1–2 connections per tRPC procedure and 4–8 in flight, but one planner request alone runs 18 procedures in parallel. A pool of 4 made the planner batch about 2 ms slower than 10 when warm, and no slower from a drained pool. The pool stays static, and a checkout now waits at most 5 s (`connectionTimeoutMillis`) instead of forever, so a stalled Postgres fails requests with a clear error rather than leaving them hanging. That can fail the end of a planner batch when Postgres is slow, which is preferred to hanging. No transaction takes a second connection while holding one, so a smaller pool can't deadlock. New revisit triggers: the Postgres machine is resized, the planner's batch changes shape, or the app runs more than two machines. Numbers in `docs/measurements.md` (2026-11-29).

### DEC-72 — Cloudflare in front: registrar, DNS, CDN, TLS — with `/api/*` cache bypass

- **Chosen:** Cloudflare Registrar for the domain. Orange-cloud DNS proxies the Fly app. Edge caching for static-asset paths; `/api/*` bypasses cache via a cache rule. TLS terminates at Cloudflare; Fly's origin cert remains for the Cloudflare-to-Fly hop.
- **Alternatives:** Direct Fly DNS (no edge); a different CDN (Fastly, CloudFront); registrar elsewhere.
- **Why it won:** Registrar, DNS, and CDN in one vendor. Edge caching for static assets reduces Fly egress and cold-path latency. DDoS protection at the edge. TLS terminated edge-side.
- **Consequences (+):** Cheap edge cache, free TLS, one DNS console.
- **Consequences (−):** Cloudflare in front means Cloudflare outages affect availability. Cache rules must keep `/api/*` excluded — a misconfigured rule could cache an authenticated response. Vendor lock-in for DNS/registrar is mild but real.
- **Revisit when:** Cloudflare pricing / policy changes meaningfully; or a misconfigured cache rule causes a security incident.
- **Cross-refs:** FEAT-06.

### DEC-73 — Off-site backup: nightly `pg_dump` to Cloudflare R2 (atop Fly daily snapshots)

- **Chosen:** Fly Postgres takes automated daily snapshots (in-vendor). A nightly GitHub Actions workflow runs `pg_dump` via `flyctl proxy` and uploads to a Cloudflare R2 bucket — off-site insurance. Restore drills documented in `OPERATIONS.md`: Fly snapshot list + restore-to-new-cluster procedure, and R2-dump-to-fresh-cluster procedure. Both rehearsed once before launch.
- **Alternatives:** Rely on Fly snapshots only; backup to S3; no backups (unacceptable).
- **Why it won:** Two backup tiers, different failure modes. Fly snapshots cover routine recovery; R2 dumps cover Fly-level catastrophe (account loss, regional disaster, vendor closure). R2 is cheap (~$0.50/month at this volume).
- **Consequences (+):** Vendor-catastrophe insurance at trivial cost. Two recovery paths.
- **Consequences (−):** `pg_dump` is logical — restore times grow with data. Restore drills require occasional re-rehearsal as procedures drift. `FLY_API_TOKEN_BACKUP` (deploy token scoped to the Postgres cluster) is a sensitive secret to rotate; kept separate from the `Deploy` workflow's `FLY_API_TOKEN` so neither workflow can authenticate against the other's app.
- **Revisit when:** Restore time becomes operationally problematic (much-larger dataset).
- **Cross-refs:** FEAT-50, FEAT-51.

### DEC-74 — Docker Compose for local dev (Postgres only)

- **Chosen:** `docker-compose.yml` declares Postgres only. Fastify and Vite run on the host for fast reload and simpler debugging.
- **Alternatives:** All services in Compose; everything on the host with a system Postgres install.
- **Why it won:** Postgres is the stateful service; everything else benefits from host-level reload. A single `docker compose up postgres` is the entire infra command for local dev.
- **Consequences (+):** Fast inner loop. Host-level debugging works without container attach.
- **Consequences (−):** Two ways to run a service (containerised Postgres, host Fastify) — slightly more setup than "everything in Compose."
- **Revisit when:** Not anticipated.
- **Cross-refs:** FEAT-02.

---

## Observability

### DEC-75 — Pino → Axiom for structured logs (30-day retention)

- **Chosen:** Fastify's Pino logs ship to Axiom via the HTTP transport. JSON structured. 30-day rolling window on Axiom's free tier.
- **Alternatives:** Better Stack, Datadog, self-hosted Loki + Grafana, console-only.
- **Why it won:** Structured JSON, cheap aggregation, generous free tier at household traffic. 30 days covers the realistic incident-response window plus margin.
- **Consequences (+):** Searchable structured logs. Cheap.
- **Consequences (−):** 30 days is a real ceiling — an incident requiring older logs has to make do without. Vendor dependency.
- **Revisit when:** An incident requires logs older than 30 days and the answer would materially differ from "we'll know next time." Or if Axiom pricing changes.
- **Cross-refs:** FEAT-44.

### DEC-76 — Sentry frontend + backend with PII scrubbing; session replay disabled

- **Chosen:** Sentry React SDK + Sentry Node SDK. `beforeSend` strips cookies, authorization headers, and email addresses. Session replay disabled.
- **Alternatives:** Better Stack errors, Rollbar, self-hosted Sentry, no error tracker.
- **Why it won:** Symmetric error capture across the stack. PII scrubbing in `beforeSend` is the standard pattern. Session replay would add a meaningful PII surface and require a cookie-consent banner for GDPR compliance — debugging value is low at two-user scale where the affected user can be asked directly.
- **Consequences (+):** Errors visible without manual log scraping. No cookie-consent banner needed.
- **Consequences (−):** `beforeSend` is a custom function — drift between the redaction logic and what's actually in payloads is a real risk that needs occasional review. No session replay means some hard-to-reproduce bugs stay hard.
- **Revisit when:** Multi-household / multi-user-per-household ships — at which point the PII vs. debug-value calculus changes and session replay may earn its consent banner.
- **Cross-refs:** FEAT-45; non-goal: "Session replay in Sentry".

### DEC-77 — `req.id` propagated end-to-end (Pino → Axiom → Sentry tag)

- **Chosen:** Fastify Pino generates a `req.id` per request and logs it on every entry. Attached to Sentry events as a tag. Cross-references logs and errors.
- **Alternatives:** OpenTelemetry distributed tracing; no trace correlation; logs and errors as separate domains.
- **Why it won:** A single ID across logs and Sentry events is enough to follow a request through both surfaces. OTel is the principled answer but introduces a collector and a pricing tier not justified at this scale.
- **Consequences (+):** Cross-system debugging works ("find the Axiom logs for this Sentry error").
- **Consequences (−):** Not full distributed tracing — no spans, no flame graphs. A future move to OTel is a non-trivial upgrade.
- **Revisit when:** Distributed tracing becomes worth its cost (it should not at this scale).
- **Cross-refs:** FEAT-03, FEAT-44, FEAT-45.

### DEC-78 — Sentry alerts at absolute thresholds (>5 errors / 5 min), not percentages

- **Chosen:** A single absolute-threshold rule in Sentry: >5 errors per 5 minutes pages.
- **Alternatives:** Percentage-based ("error rate > 1%"); error-class-based; no alerts.
- **Why it won:** Percentage thresholds page constantly at low traffic — one flaky request becomes 100% error rate. Absolute thresholds align noise with real signal.
- **Consequences (+):** No flake-induced pages. Quiet by default.
- **Consequences (−):** A genuinely-low-volume bug affecting a small percentage of requests at moderate volume could stay below the absolute threshold. At household scale, irrelevant.
- **Revisit when:** Traffic grows past the point where 5 errors is invisibly small noise relative to volume.
- **Cross-refs:** FEAT-45.

### DEC-79 — `/api/health` endpoint backs Fly health checks (verifies DB connectivity)

- **Chosen:** `/api/health` returns 200 only if the app can reach the DB. Fly's health checks call it.
- **Alternatives:** TCP-only health check; an `/api/health` that returns 200 without checking the DB; no health endpoint.
- **Why it won:** A health check that doesn't verify the DB connection misses the most common real failure mode (pool exhausted, DB unreachable). A failing health check stops bad traffic at the load-balancer layer.
- **Consequences (+):** Fly takes unhealthy machines out of rotation automatically.
- **Consequences (−):** DB hiccups cascade into "machine unhealthy" — short transient blips can cause unnecessary restarts. The check timeout / threshold needs tuning.
- **Revisit when:** Health-check flapping becomes operationally noisy.
- **Cross-refs:** FEAT-47, FEAT-05.

### DEC-80 — `/shared` typechecks only (no dist emit); `AppRouter` reaches into backend via a type-only import

- **Chosen:** `/shared/tsconfig.json` runs with `noEmit: true` and `rootDir: ".."`. TypeScript project references on `/backend` and `/frontend` (pointing at `/shared`) are removed. `shared/src/router-type.ts` re-exports `AppRouter` via a type-only relative import from `backend/src/trpc/router.ts` (erased at compile time, zero runtime crossing). `shared/package.json#main` still points at `./dist/index.js` but no build emits there today.
- **Alternatives:** (a) Keep `composite: true` and TS project references; pre-build shared to `dist/` — incompatible because `composite + rootDir` forbids reading files outside the project boundary, even for type-only imports. (b) Have the frontend `import type { AppRouter } from '@loftys-larder/backend/...'` directly and skip the shared re-export — violates the AGENTS.md "frontend imports from /shared only" rule and the FEAT-03 acceptance criterion "AppRouter exported from /shared". (c) Generate a `.d.ts` for `AppRouter` ahead of time and commit it — staleness risk on every router change.
- **Why it won:** TypeScript's composite-project model forbids reaching across workspace boundaries. The only way to honour FEAT-03's "AppRouter lives in /shared" criterion was to drop composite. `/shared` has nothing to emit yet (no schemas, no DTOs), so removing the build step is a no-op today — and the type-only import is erased at compile time, so the runtime layering AGENTS.md cares about is unaffected.
- **Consequences (+):** Single source of truth for the router type lives in `/shared` as the FEAT-03 contract requires. Frontend's `import type { AppRouter } from '@loftys-larder/shared'` works without pulling backend runtime into its bundle. No build orchestration needed for the current scope.
- **Consequences (−):** When schemas/DTOs land in `/shared` (FEAT-08 onward), backend will need them at *runtime* via `import { ... } from '@loftys-larder/shared'`. With no dist emit, the import resolves through `package.json#main → ./dist/index.js` to nothing. The FEAT that first introduces a runtime shared import has to decide between: (1) restoring a `tsc` build step for shared (still without composite — incremental builds become a per-package `pnpm --filter shared build`), (2) a tsconfig `paths` mapping that redirects `@loftys-larder/shared` to source files in dev/test, or (3) pointing shared's `exports` map at `src/` directly. None are blocked by today's setup, but the call is deferred.
- **Revisit when:** The first runtime import from `/shared` is introduced (most likely FEAT-08, when Drizzle schemas + Zod schemas start landing in `/shared`).
- **Cross-refs:** FEAT-03, FEAT-08, FEAT-09; AGENTS.md leaf-rule nuance.
- **Update (FEAT-15, 2026-06-03):** The deferred call has been made. FEAT-15's sign-in form is the first runtime import from `/shared` (`signInSchema` in `shared/src/schemas/auth.ts`). Option (2) won: `frontend/vite.config.ts` and `frontend/vitest.config.ts` both alias `@loftys-larder/shared` → `../shared/src/index.ts`. `shared/package.json` gains a real `zod` dependency. `shared/tsconfig.json` keeps `noEmit: true` — no `dist` build is written. Option (2) was preferred over (3) (`exports → src`) so a published-library `dist` build can be added later without rewriting consumers, and over (1) (`tsc` build step) to avoid build orchestration ahead of need. The **backend** still has no runtime import from `/shared`; when that lands, `tsx watch` + `esbuild` bundle both resolve the workspace symlink to `shared/src/index.ts` directly. If anything trips, fall back to a `tsconfig` `paths` mapping in `backend/tsconfig.json` mirroring the frontend's.

---

### DEC-81 — `@typescript-eslint/only-throw-error` disabled for `frontend/src/routes/**`

- **Chosen:** The strict-type-checked `@typescript-eslint/only-throw-error` rule is turned off via an override block in `eslint.config.js` for files matching `frontend/src/routes/**/*.{ts,tsx}`. Everywhere else in the repo the rule remains on (inherited from `tseslint.configs.strictTypeChecked`).
- **Alternatives:** (a) Per-line `// eslint-disable-next-line @typescript-eslint/only-throw-error` above each `throw redirect(...)` call. Multiplies as `beforeLoad` guards land on every protected route. (b) Configure the rule's `allow` option with `{ from: 'package', name: 'Redirect', package: '@tanstack/react-router' }`. Tried during FEAT-15; did not match. `redirect()`'s return type is the framework's internal `Redirect` shape (a Response-like object), not a class symbol the rule's import-resolver can hook onto. (c) Restructure to not throw. Impossible — TanStack Router's `beforeLoad` contract IS `throw redirect(...)`; there is no return-based redirect path.
- **Why it won:** The framework's documented control-flow shape can't be modelled by the rule today. The surface is small and visually self-evident (route files are short, almost always `throw redirect(...)`). The rule continues to protect every other file in the repo — domain code, helpers, plugins, procedures — where throwing a non-Error would be a real bug.
- **Consequences (+):** Zero per-line suppressions to add and maintain. Future `beforeLoad` guards on `_authed/**` children inherit the relaxation automatically.
- **Consequences (−):** Route files can throw any value silently. Acceptable because route files are short and the throw-pattern is almost always `redirect(...)`; any real error-shape regression at the route layer would surface as a downstream `TRPCError` / test failure / runtime crash long before the lint rule would catch it.
- **Revisit when:** typescript-eslint upstream supports typing-based allow-matching for tagged Response-likes (so `redirect()`'s return can be allowlisted by type rather than by import name); or if `frontend/src/routes/` grows enough non-trivial logic that the global-off bites.
- **Cross-refs:** FEAT-07 (lint contract this overrides), FEAT-15 (introducer), AGENTS.md "Formatting and linting".

### DEC-82 — Plans hard-delete; no tombstoning column on `meal_plans`

- **Chosen:** `plans.delete` is a hard `DELETE FROM meal_plans WHERE id = ? AND household_id = ?`. The FK cascade on `meal_plan_slots.plan_id` and `shopping_list_items.plan_id` cleans up dependent rows. No `is_deleted` column on `meal_plans`. The overlap rule's "non-deleted" predicate collapses to "exists" — trivially true.
- **Alternatives:** Tombstone via `is_deleted` (the FEAT-27 spec wording and the `plan.md` schema sketch both originally said this).
- **Why it won:** Tombstoning recipes is forced by referential integrity — `meal_plan_slots.recipe_id` is `ON DELETE RESTRICT` because past plans must keep rendering after a recipe is removed (DEC-21). Plans have no inverse: nothing in the schema references `meal_plans.id` outside of slots and shopping-list items, both of which cascade. Without a downstream consumer of a tombstoned plan row (no trash UI, no historical aggregate that breaks, FEAT-29 duplication copies forward not by reference) the only argument for soft-delete is reversibility — and the spec set contains no "restore" affordance for plans. Hard delete keeps the schema and the overlap rule both simpler.
- **Consequences (+):** No migration to add or maintain `is_deleted`. Overlap query is `household_id = ? AND end_date >= today AND NOT (...)` — no extra predicate. `plans.list({ status: 'past' })` shows exactly the plans the cook chose to keep, not "all plans I once made minus those I trashed".
- **Consequences (−):** A mis-clicked delete is unrecoverable unless restored from backup. Acceptable because (a) the delete affordance will be a confirm dialog (FEAT-31), (b) the FEAT-29 duplicate path means a "I deleted last week's plan and want it back" workflow has a manual re-creation route via the past-plan list, and (c) FEAT-51's nightly `pg_dump` to R2 (DEC-73) is the disaster floor.
- **Revisit when:** A "trash / restore" UI gets proposed, or a usage pattern emerges where the cook routinely deletes plans they later regret. The migration to tombstoning is additive — add a column, flip `delete` to update, gate overlap on it.
- **Cross-refs:** FEAT-27 (origin), DEC-21 (contrast: recipes *do* tombstone because slots reference them), DEC-29 (account-deletion tombstoning has independent motivation — user-row preservation for audit-trace).

### DEC-83 — Plans have no `name` column; date range is the identifier

- **Chosen:** `meal_plans` carries `(start_date, end_date)` but no `name` text column. The new-plan dialog (FEAT-31) collects start date + end date only; plan cards and list rows render the date range plus a slot-fill summary. FEAT-29 duplication identifies the copy by its new date range, not a "Copy of …" string.
- **Alternatives:** Required user-supplied name (FEAT-27's original wording, migration `0004_worthless_storm`); optional name with date-range fallback.
- **Why it won:** Single-household MVP (DEC-17) used weekly. The plan overlap rule (DEC-38) already guarantees `(start_date, end_date)` is unique within the active/future window, so the date range is a sufficient identifier on its own. Past plans are likewise distinguishable by their range. A required name adds friction at every create call (one more field to invent) with no compensating affordance — the cook isn't browsing a long list of semantically labelled plans, they're looking at a handful of recent weeks. Reversible if a real semantic-label need emerges.
- **Consequences (+):** New-plan dialog is two fields. `plans.create` input is `{ startDate, endDate }`. One less Zod schema (`planNameSchema` removed). One less surface for the planner UI to render.
- **Consequences (−):** No way to label "Christmas week" / "Whole30 reset" / etc. A future re-introduction is a small forward migration (`ALTER TABLE meal_plans ADD COLUMN name text`) and adding the field back to the create input, but cards, list views, and FEAT-29 will need to learn about it again.
- **Revisit when:** A second user joins the household and naming a plan would disambiguate "whose week is this"; or a public-archive / sharing surface (currently a non-goal) is proposed where semantic labels matter; or the user reports actively wanting to label specific plans.
- **Cross-refs:** FEAT-27 (`create` input now `{ startDate, endDate }`), FEAT-29 (duplication identifies by date range), FEAT-31 (new-plan dialog + plan card), DEC-17 (single-household assumption underpins the choice), DEC-38 (overlap rule guarantees range-as-identifier in the active window).

### DEC-84 — Drag-and-drop as an additive slot affordance on `lg+` viewports, alongside click-to-assign

- **Chosen:** On viewports `lg` (1024 px) and wider, the planner mounts a `@dnd-kit/core` `DndContext` with `PointerSensor`, `KeyboardSensor`, and a delay-activated `TouchSensor` (200 ms / 5 px tolerance). Recipe Bank rows become draggables; every slot cell becomes a droppable; populated slot cells are also draggables. Drop on an empty slot moves the source content; drop on a populated slot swaps. Click-to-assign and the slot editor remain unchanged on every viewport. Below `lg`, no DnD machinery mounts.
- **Alternatives:** Hold DEC-52 firm (no DnD anywhere); enable DnD on every viewport including phones; introduce a separate desktop-only route shell with its own interaction model.
- **Why it won:** A user override at the design-log level, not a usability-test outcome — DEC-52's revisit clause (which gates on usability evidence) is being deliberately set aside *for `lg+` viewports only*. The phone rationale ("one-handed in a kitchen", DEC-52 / DEC-53) still binds below `lg`. dnd-kit ships keyboard sensor + screen-reader announcements out of the box, satisfying DEC-55 / WCAG 2.1 AA without bespoke a11y machinery. Viewport gating (not pointer gating) catches touchscreen laptops and large tablets in landscape, where the deliberate touch-and-hold is a sensible affordance rather than the cramped-phone gesture DEC-52 rejected.
- **Consequences (+):** Power-user ergonomics on desktop, touchscreen laptops, and tablets in landscape. Click-to-assign code path is untouched, so the touch-first story remains intact on small screens. Slot-swap is a first-class operation server-side (atomic transaction in one call) rather than two sequential `slots.update` calls.
- **Consequences (−):** Two interaction models on `lg+` (drag *and* click-to-assign) to keep coherent. New runtime dependency (`@dnd-kit/core`). Bigger frontend test surface — three viewport tiers and a swap-vs-move branch on the drop handler. Rotation can change behaviour mid-session (tablet portrait ↔ landscape).
- **Revisit when:** dnd-kit becomes unmaintained or is forced into a major migration; telemetry shows DnD essentially never used; the `lg` breakpoint proves wrong (e.g. tablets in portrait emerge as the dominant DnD context, suggesting `md` would be the better gate).
- **Cross-refs:** FEAT-40 (the implementation), DEC-52 (scope narrowed by this DEC), DEC-53 (phone-first responsive, still binding below `lg`), DEC-55 (WCAG 2.1 AA — sensor a11y is in scope), DEC-36 (LWW reconciliation for the swap mutation), DEC-01 (dnd-kit must be ESM-compatible).
- **Amended — slot ↔ slot DnD now mounts at every viewport.** The `DndContext` and slot draggable/droppable wiring are no longer gated on `lg`; touch-and-hold (200 ms) lifts a populated slot on any device, and dropping on another slot moves (empty dest) or swaps (populated dest) via the same `slots.relocate` mutation. Only the **bank → slot** path stays `lg+` only, because the Recipe Bank itself stays hidden below `lg` (DEC-85). User-driven widening: slot reordering is a legitimate touch gesture on phones (well-trodden in mobile list / homescreen UIs), and the 200 ms touch-sensor delay keeps it from interfering with the slot-tap-opens-editor flow.
- **Amended (2026-09-29) — bank click-to-assign removed; the bank assigns by drag only.** Tapping a bank row no longer selects it, and tapping an empty slot no longer assigns a selected recipe (the "Tap an empty slot to assign…" hint is gone). At `lg+` the bank → slot drag is the only bank assignment path; everywhere, tapping a slot opens the slot editor, which stays the keyboard / AT and below-`lg` route to assigning a recipe (DEC-85). User-driven: two interaction models on `lg+` was the named (−) consequence above, and DnD covers the bank's job on the only viewports where the bank is mounted. It also frees the slot card for recipe click-through: live dish names on the card now link to `/recipes/$recipeId` (soft-deleted dishes never link, DEC-21). The card's editor/drag button now sits as a full-card layer under the content so the links are not nested inside it (a link inside a `<button>` is invalid) and are not on the drag node; a tap or hold on a dish name navigates rather than opening the editor or lifting the card.
- **Amended (2026-12-13) — `MouseSensor` replaces `PointerSensor`.** A finger fires `pointerdown` before `touchstart`, so the `PointerSensor` claimed every touch and the 200 ms `TouchSensor` hold never ran: on phones the browser's scroll cancelled the drag, and slot ↔ slot drag never worked by touch. The sensors are now `MouseSensor` (5 px), `KeyboardSensor` and `TouchSensor` (200 ms / 5 px), so touch always goes through the hold. Pen input now drags through the mouse events browsers emulate for it.

### DEC-85 — Hide Recipe Bank below `lg`; rely on the slot-editor sheet for recipe assignment

- **Chosen:** Below `lg` (1024 px), `<RecipeBank>` is not rendered and its `recipes.list` infinite query is not started. Tapping any slot opens the existing slot-editor sheet (FEAT-31), which already supports flipping `slot_type` and picking a recipe via the existing `SearchableCombobox`. From `lg` upward the bank renders alongside the grid, paired with DnD (DEC-84).
- **Alternatives:** Hide the bank only below `md` (768 px) — keeps a three-tier model where small tablets in portrait get a bank-above-grid layout; collapse the bank into a sticky floating button that expands into a sheet; render a compact horizontal pill bar instead of the vertical bank.
- **Why it won:** The bank and the DnD machinery are layout-coupled. The side-by-side `lg:grid-cols-[16rem_1fr]` layout is the only viewport size where the bank fits beside the grid without crowding it; below `lg`, the bank-above-grid placement was already cramped and the DnD-on-a-top-bar gesture (drag down into the scrolling grid) is awkward. Anchoring the bank to the same breakpoint as DnD collapses three tiers into two and makes the rule "bank and DnD travel together" — a single mental model. The editor's combobox is already touch-friendly and is the existing path for *changing* a slot's recipe; using it as the sole assignment path on the compact branch removes a redundant interaction model on the tightest screens.
- **Consequences (+):** Two interaction shapes instead of three: simpler hook (`useIsLargeViewport` is a boolean), simpler tests, one rule covers the bank, DnD, and the layout. More grid real estate below `lg`. No Recipe Bank network round-trip on phones or small portrait tablets. Selection state (`selectedRecipe`) and the assignment-hint banner are only mounted alongside the bank.
- **Consequences (−):** Users below `lg` (phones + small portrait tablets) no longer get a recipe-list-glance view of "what could I cook" without first opening a slot — they have to commit to a slot before browsing. The bank-as-browser affordance is gone below `lg`. The recipe combobox in the editor needs to feel as good as the bank did; if typeahead is slow on a flaky connection, the trade is worse.
- **Revisit when:** Usability testing shows users repeatedly opening multiple slots just to scan recipes; or the cook reports wanting to compare candidates before committing; or a redesign decouples the bank from the side-by-side layout.
- **Cross-refs:** FEAT-40 (the implementation), FEAT-31 (the editor sheet this relies on, and the AC this narrows), DEC-53 (phone-first responsive — this is a phone-first refinement of FEAT-31, not a departure from DEC-53), DEC-84 (DnD shares the same `lg` gate; the bank and DnD are layout-coupled), DEC-49 (combobox primitive used by the editor).

### DEC-86 — PWA network-first runtime cache for the shopping-list query (one named bucket, 3 s timeout)

- **Chosen:** Register a service worker via `vite-plugin-pwa` (`registerType: 'autoUpdate'`, dev disabled). Workbox runtime caching has exactly one rule: `NetworkFirst` against `/\/api\/trpc\/shopping\.getForPlan/` with `networkTimeoutSeconds: 3`, a named bucket (`shopping-list-network-first`), `maxEntries: 32`, and a 7-day `maxAgeSeconds`. App-shell navigations fall back to the precached `/index.html`, but the `/api/*` namespace is on the navigate-fallback denylist so a tRPC fetch is never satisfied by the SPA HTML. No other read is cached.
- **Alternatives:** (a) `StaleWhileRevalidate` for the shopping list — would render instantly from cache even when online, but means the first paint after a write can be stale; for a list where users tap items in real time, "is this what the server thinks?" matters. (b) Cache the broader `shopping.*` namespace, or `getForPlan` plus future reads — broadens the surface and risks caching state the user expects to be live. (c) Skip the timeout (let `NetworkFirst` wait indefinitely) — on flaky networks the user stares at a spinner when a 3 s fallback would already have rendered the last-known list. (d) Network-only for everything; opt cached reads in per-feature later — defers the PWA work but blocks FEAT-43 (the offline mutation queue needs an SW already running).
- **Why it won:** `NetworkFirst` matches the household model: the server is the source of truth, and the offline-read affordance is a fallback, not the default. The 3 s timeout is aligned with the Fly cold-start budget (DEC-63 / DEC-64) — if the server hasn't responded by then, the user is on a path where cached-with-staleness beats blank-with-spinner. Naming the cache bucket lets FEAT-43 and ops inspect or evict it independently of the precache. Limiting the rule to `shopping.getForPlan` keeps the cache surface tight, honours the cross-cutting #16 invariant (don't change the tRPC URL shape; match the procedure segment, not the query string), and avoids accidentally caching mutations or unrelated reads.
- **Consequences (+):** Killing connectivity and reloading still renders the last-fetched shopping list. The SW + manifest also unlock "install app" on supporting browsers and add-to-home-screen on iOS. Unblocks FEAT-43 (offline mutation queue depends on an SW already shipping). Cache rule is colocated with the URL pattern it depends on (`src/lib/pwa-config.ts`) and unit-tested without invoking a full `vite build`.
- **Consequences (−):** A new dependency (`vite-plugin-pwa`, `workbox-window`) and one more thing to keep in sync if `httpBatchLink` is ever swapped (cross-cutting #16 already names this risk). `autoUpdate` installs new SW versions silently — a user mid-shop won't see a "new version available" banner; they get it on next full reload. The cache rule is hand-written, not derived from the tRPC client, so a procedure rename on the backend (`shopping.getForPlan` → something else) silently misses the cache until the regex is updated. The Workbox precache also stores every static asset emitted by Vite, growing the install footprint — acceptable today, worth re-checking if the frontend bundle grows past a few hundred KB. Icons are placeholder solid-colour PNGs; final brand art needs to land before production install.
- **Revisit when:** A second offline-friendly read appears (introduce a second runtime cache rule or generalise the pattern); the offline mutation queue (FEAT-43) finds the LWW behaviour ships visible bugs (DEC-36 trigger); a procedure rename or `httpBatchLink` swap forces the cache rule into sync; users report stale data because a `NetworkFirst` cache served them after a write they expected to land — at which point evict on the toggle mutation or shorten `maxAgeSeconds`.
- **Cross-refs:** FEAT-42 (the implementation), FEAT-43 (the offline mutation queue this unblocks), DEC-63 / DEC-64 (3 s timeout alignment), cross-cutting concern #16 (tRPC URL shape — the cache rule depends on this not changing), DEC-49 (plain-text user content; nothing about the manifest contradicts it), DEC-50 (Cloudinary direct uploads are unaffected — the SW does not intercept that origin).

### DEC-87 — Remove full↔batch pairing; recipes are base / serving variation / standalone

- **Chosen:** Drop `paired_recipe_id` entirely — the column, its FK, the `recipes_paired_not_self` CHECK, the application-layer symmetry transaction, and the slot "switch to full / switch to batch" affordance. The recipe model is now the three-way classification in DEC-23 (base / serving variation / standalone). "Batch version" is renamed "serving variation" throughout code, tests, and docs. A serving variation's link to its base stays **derived**: when a slot in the same plan cooks that base the supply is recognised with no stored link (DEC-24); when none does, placement is still allowed and the existing soft warning fires (DEC-39), since the base may have been prepped in an earlier period. A slot can both cook a base and eat a serving variation — unchanged (`cooks_base_recipe_id` + `recipe_id`).
- **Supersedes:** DEC-26 (the `paired_recipe_id` symmetry transaction). **Amends:** DEC-23 (drops the pairing leg of the two-level model). **Removes:** FEAT-33 (Pair switch UI) and cross-cutting concern #12 (pair-symmetry transaction pattern).
- **Alternatives:** (a) Keep pairing — but it was a second, overlapping way to express "two forms of the same dish" on top of `base_recipe_id`, and its symmetry write was the trickiest in the project for little observed value. (b) Auto-write the base cook onto the slot when a serving variation is placed — rejected as too eager and closer to the snapshotting the project avoids (DEC-22); the derived warning already conveys the optional supply. (c) Persist an explicit slot↔slot supply link — rejected as over-design and snapshot-like.
- **Why it won:** One clear classification with the XOR CHECK (`recipes_base_xor_variation`) as the single source of truth; the derived supply scan already gave users the meaningful signal. Removing pairing deletes the project's most error-prone write path and a whole picker/affordance surface.
- **Consequences (+):** Smaller schema and write surface; one fewer self-FK; the recipe editor and slot editor each lose a picker/affordance; the supply story is purely derived and easy to reason about.
- **Consequences (−):** Users lose the one-tap "switch this slot between the full and batch recipe" affordance — they re-pick the recipe instead. Existing `paired_recipe_id` data is dropped by the migration (it fed no other table, so no historical-render impact).
- **Revisit when:** A real need resurfaces for a first-class "two forms of one dish" link that `base_recipe_id` + the derived supply scan can't express.
- **Cross-refs:** DEC-23, DEC-24, DEC-26 (superseded), DEC-39; FEAT-23, FEAT-32; non-goal: "Nested base recipes".

### DEC-88 — Base consumption balance: 1 serving = 1 base serving, running cook-before-eat, planning-only

- **Chosen:** Cooked base is a pool that meals draw down at **1 eaten serving = 1 base serving**. A per-base running balance is computed over the plan in cook-before-eat order (date, then occasion: Lunch < Dinner): each slot adds its `cooks_base_servings`, then subtracts `number_of_servings` for any meal that draws on a base — `consumedBase(slot) = recipe.is_base ? recipe.id : recipe.base_recipe_id` (so eating a *variation of B* and eating *B itself* both consume). A slot whose running balance goes negative is flagged as a **shortfall** (a soft, non-blocking warning, "short by N"); the end-of-plan leftover per base is surfaced as "remaining". This is **planning-only** — it does not affect the shopping list (which provisions from `cooks_base_servings`, DEC-24) or plant-points. Replaces the boolean presence check from DEC-39. Computed client-side over the cached plan (`frontend/src/lib/serving-variation-supply.ts`, `deriveBaseBalances`); no server-side twin (the prior unused backend predicate was deleted).
- **Alternatives:** (a) Per-recipe consumption ratio (a variation declares base-per-serving) — more precise but needs a schema column for a precision the household hasn't asked for. (b) Plan-total shortfall ignoring order — simpler but wouldn't catch "ate it before cooking it." (c) Keep boolean presence (DEC-39) — coarse: it can't tell "some base, but not enough." (d) Count consumption toward the shopping list — wrong: you buy ingredients for what you *cook*, not what you eat from the batch.
- **Why it won:** 1:1 needs no schema change and matches how the household reasons ("cooked 12, that's twelve meals"); the running balance respects "cook before you eat"; planning-only keeps it from perturbing the shopping math.
- **Consequences (+):** Quantity-aware nudges replace a blunt presence flag; "cook 4, eat 4" on one slot self-balances; the base-cook modal shows leftover at a glance.
- **Consequences (−):** A variation that genuinely uses more/less than one base serving is mis-counted until a ratio model lands. A base eaten as a meal consumes the pool, so eating a base you didn't batch-cook reads as a shortfall (the intended nudge, but a surprise if you think of it as a fresh standalone meal).
- **Revisit when:** A real recipe needs a non-1:1 base ratio (introduce the per-recipe ratio from alternative (a)).
- **Cross-refs:** DEC-24 (cooked base on slots, decoupled), DEC-39 (the soft warning this upgrades), FEAT-32; non-goal: "Nested base recipes".

### DEC-89 — Composable meal occasions: a slot owns a list of dish items

- **Chosen:** A slot no longer carries one eaten recipe + one base-cook pair. It owns a list of **items** in a `meal_plan_slot_items` table (`{ slot_id, recipe_id, servings, kind, sort_order }`, `kind ∈ {eat, cook_ahead}`). `eat` items are the dishes eaten at the occasion (a main, sides, dessert); `cook_ahead` items are bases produced in bulk for later meals. The slot keeps a status (`slot_type`) plus slot-level `chef_user_id` + `comment`. App-layer rules: `eat` items only when `slot_type='recipe'` (and `recipe` iff ≥1 eat item); `cook_ahead` items reference an `is_base` recipe and are allowed on any slot type. `slots.update` is full-replace over the items; `relocate` swaps items + meta; aggregation, plant-points, and the consumption balance (DEC-88) all read items (eat → meal contribution, cook_ahead → base contribution).
- **Supersedes:** DEC-24 (the per-slot `cooks_base_recipe_id`/`cooks_base_servings` fields — a base cook is now a `cook_ahead` item). **Amends:** DEC-25 (the `slot_type` enum stays, but the `recipe_id`-iff-`slot_type` CHECK is replaced by the item rules above), and generalises DEC-88's balance to items.
- **Alternatives:** (a) Keep one recipe per slot — can't express sides/desserts, the real driver. (b) Collapse `slot_type` into item kinds (no slot status) — bigger model change; loses the cheap "eat out / takeaway / leftovers" status and the prep-on-any-slot story. (c) Per-item chef/comment — more surface for no surfaced need; chef/comment stay slot-level.
- **Consequences (+):** Occasions are composable (main + side + dessert); base cooking is one unified mechanism, not a bolted-on second field; the two-modal editor (meal vs base) maps onto the two item kinds.
- **Consequences (−):** A schema migration with a data move (folding legacy `recipe_id`/`cooks_base_*` into items) that runs straight to `main` (DEC-40); every slot consumer (procedures, aggregation, plant-points, optimistic hooks, the planner UI) reads items now; the `recipe`-status-iff-items coupling is app-enforced, not a DB CHECK.
- **Revisit when:** A need appears for per-item chef/comment, or for slot statuses to become item kinds.
- **Cross-refs:** DEC-24 (superseded), DEC-25 (amended), DEC-88; FEAT-30, FEAT-31, FEAT-32, FEAT-36, FEAT-41.

### DEC-90 — Leftovers slots name their source; a plan-meal leftover is an `eat` item that draws the base pool

- **Chosen:** A `leftovers` slot records *what* is being eaten via a new `leftovers_source` enum (`plan_meal | takeaway | other`) on `meal_plan_slots`, coupled to the status by a CHECK: `slot_type = 'leftovers'` **iff** `leftovers_source IS NOT NULL`. A **`plan_meal`** leftover reuses the DEC-89 item model — it is the slot's single `eat` item, FK'd to the source recipe — so it draws the base consumption pool down (DEC-88) with no new mechanism, shows the dish name, and ties into the shortfall/"left in plan" math. **`takeaway`** / **`other`** are bare markers (no items). The editor offers earlier *Cooking*-slot dishes (deduped by recipe, `(date, occasion)`-ordered to match the consumption walk) plus Takeaway and Other; the dropdown is the only constraint on "earlier in plan" — the backend validates recipe-in-household and the single-eat-item shape but does **not** hard-enforce ordering (LWW, DEC-36). `other` is a bare marker, not free text (all user text is plain and this needs none).
- **Shopping exclusion:** the buy-list aggregation now scopes `eat`-item contributions to `slot_type = 'recipe'` (`selectMealRecipeContributions` and the eat branch of `selectIngredientContributions`). Without this, a plan-meal leftover's `eat` item would re-add the source recipe's ingredients — double-buying for a meal already provisioned at its Cooking slot. Consumption (base drawdown) is slot-type-agnostic and still counts the leftover; only provisioning is scoped.
- **Amends:** DEC-25 (the `slot_type` enum is unchanged, but `leftovers` now carries the coupled `leftovers_source`) and DEC-89 (a leftovers slot may hold exactly one `eat` item, where before `eat` items implied `slot_type='recipe'`). Builds on DEC-88 (the leftover draws the same 1:1 pool).
- **Alternatives:** (a) Free-text "what are you eating" — loses the FK, so no dish name, no consumption tie-in, and invites rich-text creep (DEC-49). (b) A dummy "Leftovers" recipe — rejected by DEC-25. (c) A separate `leftovers_of_slot_id` FK to the *source slot* rather than the recipe — more precise about which batch, but snapshot-like and brittle under edits (DEC-22); the recipe FK + derived pool is enough. (d) Leftover adds nothing to consumption (pure marker even for a plan meal) — then "left in plan" overstates supply; the whole point is that eating leftovers draws the batch down.
- **Why it won:** Reuses the existing `eat`-item machinery, so base drawdown, shortfall, and "left in plan" work for free; the enum + CHECK keep the three leftover shapes honest at the DB; the shopping scope is the one surgical guard needed to stop double-buying.
- **Consequences (+):** A leftover of a batch-cooked meal correctly depletes the pool and surfaces a shortfall when you plan to eat more than was cooked (worded around the *meal* for a non-base dish); takeaway/other stay cheap markers; no new table.
- **Consequences (−):** A schema migration straight to `main` (DEC-40) — hand-edited to backfill any pre-existing bare `leftovers` rows to `'other'` before the CHECK validates them. Plant-points still counts a leftover `eat` item as a plant eaten that day (deliberate — you did eat it; plan-level uses COUNT DISTINCT so no inflation). The "earlier in plan" rule lives only in the frontend dropdown, not the backend.
- **Revisit when:** A leftover needs to name the *specific* source batch (introduce alternative (c)'s slot FK), or "earlier in plan" needs server-side enforcement.
- **Cross-refs:** DEC-25 (amended), DEC-88, DEC-89 (amended), DEC-22, DEC-36, DEC-40, DEC-49.

### DEC-91 — Per-dish `prepared` / `eaten` quantities replace the single `servings` + `kind` split

- **Chosen:** Every `meal_plan_slot_items` row carries two quantities — **`prepared`** (portions cooked) and **`eaten`** (portions consumed at this occasion) — replacing the single `servings` smallint and **retiring the `kind` enum** (`eat | cook_ahead`). Both are `smallint >= 0` with `prepared + eaten > 0` (CHECK). A dish's *role* is now derived from its quantities rather than stored: it **produces** surplus when `prepared > eaten`, it **consumes** when `eaten > 0`. A pure cook-ahead batch is `prepared=N, eaten=0`; a normal dish is `prepared=eaten`; a leftovers/eat-out row is `prepared=0, eaten=N`. The base-vs-variation distinction stays entirely on the recipe (`is_base` / `base_recipe_id`), independent of quantity.
- **Consumption balance (generalises DEC-88):** the running cook-before-eat pool is now keyed by **every recipe id**, not just bases. Walking slots in `(date, occasion)` order, each slot first **produces** (`balance[recipeId] += prepared` for every item), then **consumes**: a *variation* draws its base pool by its own `prepared` (`balance[baseRecipeId] -= prepared` — making N variation portions needs N base portions), and every item draws its own pool by `eaten` (`balance[recipeId] -= eaten`). A draw below zero is the slot's shortfall. End-of-plan `balance` per recipe is "left in plan" — now meaningful for standalone meals and variations, not only bases. So over-cooking a **standalone** or a **variation** (case b) and eating the surplus at a later leftovers slot works with no new mechanism, and eating some of a cook-ahead base on the day (case a) is one row (`prepared=6, eaten=4`) instead of a confusing cook_ahead + eat pair of the same recipe.
- **Shopping (simplifies DEC-89/DEC-90):** the buy list is a **single scan over items with `prepared > 0`, scaled by `prepared`** (`quantity * prepared / baseServings`), each recipe contributing only its own `recipe_ingredients` rows. This collapses the former two-path union (`selectMealRecipeContributions` eat-path + `selectCooksBaseContributions` cook_ahead-path) into one, and **makes DEC-90's `slot_type='recipe'` shopping-exclusion redundant**: a leftovers/eat-out/takeaway consumption row has `prepared=0`, so it contributes nothing without any slot-type guard. It also removes the old latent double-buy when a base was both `cook_ahead` and eaten directly.
- **App-layer item rules (replace the `kind`-based ones in DEC-89):** a `recipe` slot needs ≥1 item with `eaten > 0`; `empty`/`eat_out`/`takeaway` allow no item with `eaten > 0` (prepared-only cook-ahead rows are still allowed on any slot type); a `plan_meal` leftovers slot holds exactly one pure-consume item (`prepared=0, eaten>0`); `takeaway`/`other` leftovers hold none. The "a cook-ahead must be a base" rule is **dropped** — any recipe may be over-cooked now.
- **Plant points (FEAT-41) now count only what's *eaten*:** the day/plan plant-point union keys its eat + serving-variation-base sources on `eaten > 0` and **drops the former cook-ahead source**. A dish contributes its plants only once it's eaten (`eaten > 0`); a batch cooked purely for later no longer counts on the cooking day — its plants land on the day/slot it is actually eaten (a later meal or leftovers slot, which carries `eaten > 0`). An eaten variation still pulls its base's plants via the traversal source. This changes the pre-DEC-91 behaviour, where a cooked base counted on its cook day regardless of consumption.
- **Supersedes/amends:** amends **DEC-88** (pool keyed by every recipe, variation base-draw by `prepared` not `eaten`), **DEC-89** (item shape is `{prepared, eaten}` not `{servings, kind}`; `kind` retired; the eat/cook_ahead contribution split collapses to one prepared-scaled scan), and **DEC-90** (the shopping-exclusion scope is now redundant and removed; leftovers still draw the pool via `eaten`).
- **Alternatives:** (a) Keep `kind` and add a second nullable quantity — leaves two overlapping surplus concepts and keeps the base-only limitation. (b) Per-serving conversion ratios between variation and base — more precise but a schema/UX cost the household hasn't asked for (still 1:1). (c) A `source_slot_id` FK so leftovers name the exact batch — snapshot-like and brittle (DEC-22); the per-recipe pool is enough. (d) Keep surplus as a separate cook_ahead row — the case (a)/(b) awkwardness and the latent double-buy are exactly what this removes.
- **Why it won:** one uniform per-dish shape expresses cook-more-than-you-eat for *every* recipe, closes the two real gaps, and makes both downstream consumers simpler — shopping becomes a single `prepared`-scaled scan and the balance is one produce-then-consume walk. `prepared`-driven provisioning matches "buy for what you cook," and `eaten`-driven consumption matches "the pool drains as you eat."
- **Consequences (+):** standalone/variation leftovers are first-class; the "(N left in plan)" hint generalises; shopping loses a whole contribution path and a slot-type special-case; the same numbers drive the editor, the card, the balance, and the buy list.
- **Consequences (−):** a schema migration straight to `main` (DEC-40) with a data backfill (`eat → prepared=eaten=servings`; `cook_ahead → prepared=servings, eaten=0`) before dropping `servings` + the `slot_item_kind` enum; every item consumer (schemas, procedures, shopping, balance, planner UI, tests) changes at once; the 1:1 base⇄variation assumption from DEC-88 remains (now applied to `prepared`).
- **Revisit when:** a real recipe needs a non-1:1 base⇄variation ratio, or leftovers need to name a specific source batch.
- **Cross-refs:** DEC-88 (amended), DEC-89 (amended), DEC-90 (amended), DEC-18, DEC-19, DEC-22, DEC-36, DEC-40; FEAT-30, FEAT-31, FEAT-32, FEAT-36.

### DEC-92 — The `/shopping` index defaults to the imminent upcoming plan, not merely the active one

- **Chosen:** The bare `/shopping` route resolves to a plan by precedence: **(1)** the soonest **future** plan whose `startDate` falls within a 2-day shop horizon (`startDate <= todayInLondon() + 2`), else **(2)** the **active** plan (today within `[startDate, endDate]`), else **(3)** the soonest future plan regardless of horizon, else **(4)** a "no current or upcoming plan" empty state. Resolution is client-side in `frontend/src/routes/-components/shopping-index-page.tsx` over two bounded `plans.list` reads (`status: 'active'` + `status: 'future'`); status is derived from the item's `startDate`/`endDate` against `todayInLondon()` since `planListItemSchema` carries no status field. The horizon uses a new `addCivilDays` helper in the frontend `date-utils`. Once on a list, a **segmented-tab picker** (`frontend/src/components/shopping/plan-picker.tsx`) in the shopping-page header lets the cook switch between the live lists: one tab per active + future plan (past plans excluded — reached via `/plans`), labelled by compact date range (`formatShortDayRangeLabel`), the shown plan marked `aria-current="page"`. It hides itself below two live plans, so the common single-plan case shows nothing. The auto-selection sets the default landing; the picker only makes switching between current and upcoming visible.
- **Why it won:** the household's real workflow is a single online order placed **the night before a plan starts** (the same single-shop assumption behind DEC-37). On that eve the outgoing plan is still `active` by the date buckets, so a naive "default to the active plan" hands the cook the wrong list on exactly the night the shop happens. Anchoring the default on the *upcoming* plan within a short horizon matches when the shopping action actually occurs. The 2-day (rather than 1-day) window lets the order go in a night early without losing the default.
- **Alternatives:** (a) Default to the active plan (prior behaviour) — wrong list on shop night. (b) Always prefer any future plan over the active one — hijacks a mid-week top-up of the current list as soon as next week's plan is created. (c) A chooser whenever two non-past plans coexist — an extra tap on the dominant path to avoid a rare wrong guess; rejected for friction (the switcher already covers the exception). (d) 1-day horizon — correct only on the literal eve; too tight for ordering a night early. (e) Resolve server-side via a new "plan to shop for" field/procedure — larger surface than a client-side pick over data already fetched.
- **Consequences (+):** the common path (open the app the night before, get next week's list) needs zero interaction; no schema or lifecycle change; the shopping list stays strictly per-plan (a plan ending never "clears" — it's simply no longer the default). Two bounded reads avoid dragging in all past plans that `status: 'all'` would. The picker keeps the outgoing list one visible tap away during the overlap window.
- **Consequences (−):** the horizon is a hardcoded constant, not user-configurable; client-side status derivation duplicates the backend's bucketing logic (kept in sync via `todayInLondon`); the picker labels assume a small number of live plans (segmented tabs get wide beyond ~3 — acceptable since the current + upcoming window is realistically two, and it would fall back to a dropdown if that ever changed).
- **Revisit when:** the household moves to multiple shops per plan (interacts with DEC-37's `shop_date` upgrade path), or the 2-day horizon proves wrong in lived use.
- **Cross-refs:** DEC-33 (Europe/London civil dates), DEC-37 (single-shop assumption), DEC-82 (per-plan shopping list, hard-delete cascade); FEAT-27 (plan status buckets), FEAT-38, FEAT-39.
- **Amended (2026-11-15) at FEAT-80.** A plan that has ended no longer links to its shopping list: the Shopping list button is hidden on its card in `/plans` and in the planner header. Once shopping can reserve stock and tick Staples (DEC-118), an old list's ticks would change today's household-wide Staple state and reserve food for meals already eaten. The route itself isn't blocked.

### DEC-93 — 30-day rolling sessions, with a recent-sign-in requirement on account deletion

- **Chosen:** Set Better Auth `session.expiresIn` to 30 days and keep `session.updateAge` at 1 day (currently implicit defaults of 7 days / 1 day in `backend/src/auth/index.ts`). A session idle for 30 days expires; any authenticated request more than a day after the last refresh pushes expiry out another 30 days. Paired with two compensating controls: **(1)** `user.deleteAccount` rejects with `FORBIDDEN` / `cause: { code: 'ACCOUNT_DELETE_REAUTH_REQUIRED' }` when `ctx.session.createdAt` is more than 24 hours old, and the Settings page routes the user through a fresh magic link before retrying (`createdAt` is fixed at sign-in; rolling refresh only moves `expiresAt`/`updatedAt`). **(2)** `OPERATIONS.md` gains a revocation step: removing an address from `MAGIC_LINK_ALLOWED_EMAILS` is followed by deleting that user's `sessions` rows, since the allow-list only gates *new* magic links.
- **Alternatives:** (a) Keep the 7-day default — a weekly-use household app would see regular re-sign-ins for no meaningful security gain given the data at stake. (b) 90-day rolling — marginal convenience over 30 days while tripling the lifetime of a stolen or forgotten session. (c) Absolute maximum session lifetime on top of the idle window — Better Auth has no native cap; bolting one on means custom session-validation code, which widens the auth surface beyond "read the session" (cross-cutting #17). (d) Rely on Better Auth's `freshAge` for deletion — it only guards Better Auth's own endpoints; `deleteAccount` is a tRPC procedure, so the check has to be ours. (e) A "sign out everywhere" UI via `revokeSessions` — useful, but a new auth-surface feature; deferred rather than folded in here.
- **Why it won:** The protected data is household recipes and meal plans — low sensitivity — and the realistic threat is a shared or lost device, not a targeted attacker. A 30-day idle window means weekly users effectively never re-authenticate, while a device abandoned for a month signs itself out. Fewer magic-link emails also slightly reduces the habituation that makes link-phishing work. The one irreversible action reachable from a session (account deletion, DEC-29) is exactly where a long-lived session is most dangerous, so it alone requires proof of recent inbox access.
- **Consequences (+):** Sign-in friction drops to near-zero for active users. Deletion hardening costs no schema change (`sessions.created_at` already exists). Revocation on deletion is already complete: `sessions` cascade from `users` and `cookieCache` is off, so a deleted user's sessions die on the next request everywhere (covered in `backend/test/user-procedures.test.ts`).
- **Consequences (−):** A stolen session cookie is usable for up to 30 days idle — indefinitely if the thief keeps using it — because there is no absolute cap. Offboarding via the allow-list is a manual two-step (secret change + session delete) until a revocation tool exists. Users deleting their account from a long-lived session must round-trip through email first. The `sessions` table holds more concurrently-live rows (immaterial at household scale).
- **Revisit when:** The app gains data materially more sensitive than meal plans; multi-household lands (a revoked member retaining access to another household's data changes the risk); a session-theft incident occurs; or Better Auth ships a native absolute-lifetime option.
- **Cross-refs:** DEC-29 (tombstoning account deletion), DEC-41 (magic-link only), DEC-42 (Better Auth), DEC-43 (cookie posture); FEAT-14, FEAT-35; cross-cutting #17.

### DEC-94 — Method steps carry an optional safety note and an optional tip, as structured plain-text fields

- **Chosen:** Add two nullable plain-text columns to the method-step table, `safety_note` and `tip`. A step can have neither, one, or both, and at most one of each. Both go through the existing full-replace method write. The shared step schemas gain two optional fields, trimmed and capped at 1000 characters (`RECIPE_STEP_NOTE_MAX_LENGTH`), with a blank string normalised to `null` so "no note" has exactly one stored form. The recipe editor shows "+ Safety note" and "+ Tip" affordances per step that reveal an auto-sizing textarea. The recipe detail page renders each note as a callout under its step: safety is warning-toned, tip is neutral or positive. Each callout has an icon and a text label ("Safety" / "Tip"), so meaning never relies on colour alone. Notes appear only beneath their own step; there is no recipe-level safety summary in v1.
- **Alternatives:** (a) Inline formatting markup in `instruction` (`**bold**`, colour tokens) parsed into React elements. It keeps XSS safety, but it amends DEC-49, adds a parser with escaping edge cases, and expresses "this is a warning" as presentation rather than meaning. (b) A step `kind` enum (normal / safety / tip) with callouts as their own rows between steps. `stepNumber` would have to skip callout rows, and a callout's link to its step would depend only on position, which breaks under reorder or delete. (c) A child `method_step_notes` table allowing any number of notes per step: more flexible, but a join and a list editor for a need nobody has shown. (d) A rich-text editor storing HTML: rejected by DEC-49.
- **Why it won:** The actual need is to flag safety points and tips, not general emphasis. Structure expresses that directly: the meaning lives in the data, the rendering is consistent, and every field stays plain text rendered through React's escaping. DEC-49's guarantees are untouched: no markup, no sanitiser, no `dangerouslySetInnerHTML`. Nullable columns mean existing rows need no backfill, and step numbering is unchanged.
- **Consequences (+):** DEC-49 stands as written. The change is additive with a trivial migration. Callouts look the same on every recipe, and a note stays attached to its step through reorders, because it is part of the step row.
- **Consequences (−):** The cap is one note per kind per step; a step that needs two warnings has to combine them into one note. Callouts have fixed styling, so ad-hoc emphasis (bold a single word) is still unavailable. Only two note kinds exist; adding a third ("make ahead", "allergen") needs a column plus schema, editor and render changes, not a config entry.
- **Revisit when:** Steps regularly need more than one note of a kind, or a third kind appears (move to a child table with a `kind` enum). Also revisit if safety notes are regularly missed because they sit under individual steps (add a recipe-level summary).
- **Cross-refs:** DEC-49 (plain-text user content, which this complies with), DEC-19 / DEC-18 (unaffected; notes are free text, not quantities); FEAT-21 (recipe editor); non-goal: "Rich text in user-generated content" (narrowed to exclude structured step notes).

### DEC-95 — Step text gets automatic bold on times, temperatures, quantities and ingredient names, worked out at render time

- **Chosen:** The recipe detail page bolds parts of each method step's `instruction` automatically. Four kinds of span qualify: times (a number or range followed by sec/min/hr words, e.g. "20 mins", "1–2 hours"); temperatures ("200°C", "180 °C fan", "gas mark 4"); quantities (a number followed by a common unit — g, kg, ml, l, tsp, tbsp, cup, pinch — or any unit the recipe's own ingredient lines use); and the recipe's own ingredient names (whole-word, case-insensitive, simple `s`/`es` plurals, bracketed parts of the name ignored). Where spans overlap the longest wins, so "olive oil" beats "oil". A number on its own is never bolded. The logic is a pure function, `frontend/src/lib/step-highlights.ts`, that splits the text into plain and bold segments; `components/step-instruction.tsx` renders them as text nodes and `<strong>`. Nothing is stored and there's no syntax for users to type. The editor still shows the raw text, and safety notes and tips aren't highlighted.
- **Alternatives:** (a) A user-typed `**bold**` convention parsed into React elements. It lets users emphasise anything, but it's markup in stored text, so it amends DEC-49 and the rich-text non-goal, and invites italic/links next. (b) `react-markdown`. A new dependency for a much bigger surface (links, images → CSP) than bold needs. (c) A rich-text editor. Rejected by DEC-49. (d) Storing bold ranges as character offsets in a new column. Needs a schema change, and the offsets break whenever the text is edited. (e) Do nothing and rely on DEC-94 callouts. Doesn't help with skimming a step for its numbers.
- **Why it won:** The need was making steps easier to skim, and the things people skim for — how long, how hot, how much, which ingredient — can be spotted automatically. Because the emphasis is derived at display time, the stored text stays plain and DEC-49's guarantees hold: no markup, no sanitiser, no `dangerouslySetInnerHTML`, React text nodes only. No schema, API or dependency change.
- **Consequences (+):** Every recipe gets consistent emphasis, including existing ones, with no effort from whoever wrote it. Frontend-only, and easy to tune in one file with a table of unit tests.
- **Consequences (−):** Users can't choose what to bold, and can't stop something being bolded. It's a heuristic, so it will miss things: shortened ingredient names ("the oil" for "Olive Oil"), irregular plurals ("leaves"/"leaf"), and wordy times ("a few minutes", "overnight"). Bare `C`/`F` after a number counts as a temperature, so an odd false positive is possible. Units are matched against a fixed list plus the recipe's own units; a unit used only in step text and not in the list stays plain. Matching is English-only.
- **Revisit when:** Wrong or missing bold is noticed often enough to annoy (tune the patterns, or add a per-recipe opt-out), or users want to emphasise their own choice of words (then option (a), with a DEC-49 amendment).
- **Cross-refs:** DEC-49 (complies: stored text unchanged), DEC-94 (notes left un-highlighted), DEC-18 (quantities in step text are only displayed, never converted); FEAT-21 (recipe editor, unchanged); non-goal: "Rich text in user-generated content" (narrowed to exclude derived emphasis).
- **Amended (2026-10-03) by DEC-98 and DEC-99.** While the recipe page is scaled to a number other than `baseServings`, quantities in step text are no longer bolded, because they show the original portions. The matcher is also reused, with a last-word fallback, to suggest each step's ingredient links in the editor.

### DEC-96 — Method steps carry an optional prep-ahead mark, summarised in a "Plan ahead" block above the method

- **Chosen:** Add a nullable `prep_ahead` column to `recipe_method`, typed by a new `step_prep_ahead` Postgres enum (`optional` = can be done ahead, `required` = must be started ahead, such as marinating or soaking). `NULL` is an ordinary on-the-day step. The shared `stepPrepAheadSchema` is part of both the detail DTO and the method full-replace input, so the mark goes through the existing `replaceMethod` write with no new procedure. The editor gives each step a "Prep ahead" select ("On the day" / "Can be done ahead" / "Must be done ahead"). The recipe detail page shows a **Plan ahead** section between the ingredients and the method, and only when at least one step is marked. It lists "Must be done ahead" steps first, then "Can be done ahead", each as "Step N: <instruction>" with DEC-95 highlighting. Each marked step also gets a badge in the method list. Badges and group headings carry an icon and a text label, so meaning never relies on colour alone. Recipe page only: the planner does not show prep-ahead steps.
- **Alternatives:** (a) Write it in the DEC-94 tip. Needs no schema, but the steps can't be summarised or filtered, and the note stays hidden under its step. (b) Detect "overnight", "marinate" and "make ahead" in step text, as DEC-95 does. A false negative on a must-start-ahead step is exactly the failure that ruins dinner, so a heuristic can't be the only signal. (c) A third DEC-94 note kind (`make_ahead` text). This hits DEC-94's own revisit trigger (a third kind means a child table with a `kind` enum), and a note is the wrong shape for what is a property of the step. (d) A mark plus a structured lead time (`same_day` / `day_before` / `n_days`), feeding "tomorrow's prep" reminders in the planner. That is a planner feature in its own right, and it edges towards the cook-mode non-goal.
- **Why it won:** "This step happens ahead of cooking day" is a property of the step, not a comment on it, so a single enum column says it directly and lets the page pull those steps out into one summary. Two values keep the distinction that matters: a must-start-ahead step has to catch the eye when choosing what to cook, while a can-do-ahead step is only a convenience. The timing detail ("overnight", "2 hours") is already in the instruction and already bolded by DEC-95, and how-to detail (storage) goes in the tip.
- **Consequences (+):** Small additive migration with no backfill. The mark stays attached to its step through reorders, because it's part of the step row. There are no new helpers or dependencies, and DEC-49 is unaffected (no user text is added).
- **Consequences (−):** There's no structured lead time, so nothing can tell you when to start. Adding a value to the enum later needs a migration. Existing recipes have no marks until someone edits them. A stale client bundle that predates the field will fail `replaceMethod` validation until it reloads (as with DEC-94).
- **Revisit when:** A must-start-ahead step is missed because the recipe page wasn't opened in time. That's the trigger for alternative (d), surfacing the steps in the planner the day before, with a lead time. Also revisit if marks go unused.
- **Cross-refs:** DEC-94 (step notes; this deliberately isn't a third note kind), DEC-95 (highlighting reused in the summary), DEC-49 (unaffected), DEC-23 (the "prep step abstraction" there is about sub-recipes, not step timing); FEAT-21 (recipe editor); non-goal: "Cook-mode timers, hands-free advance and shared progress" (not entered: no timers, no reminders; renamed from "Cook-mode / step-by-step / timer integration" by DEC-116).

### DEC-97 — Recipes carry free-form organising tags, from a household tag table, created by typing

> **Amended by DEC-100** — on the recipes page, the tag filter is now a
> checklist in a popover beside the source, time and ingredient filters, and
> its state lives in the URL. The Recipe Bank and slot-editor picker keep the
> toggle row and `useState`.

- **Chosen:** Two new tables. `recipe_tags` (`id`, `household_id`, `name`) holds the household's tag vocabulary, with a unique index on `(household_id, lower(name))`. `recipe_tag_links` (`recipe_id`, `tag_id`, composite PK) attaches tags to recipes. Tag names are plain text (DEC-49), trimmed, with inner whitespace collapsed, capped at 40 characters. A recipe has at most 10 tags. The shared schemas live in `/shared/src/schemas/recipes.ts`. Tags are written by a full-replace procedure on the recipe that takes tag *names*: inside `withTransaction` it upserts any unknown name into `recipe_tags` (matching case-insensitively, so "Weeknight" reuses "weeknight"), then replaces the recipe's links. The editor adds tags through the searchable combobox's existing `onCreate`, shown as removable chips. Tags appear as chips on recipe cards and the detail page. `recipes.list` gains an optional tag filter, which the recipes page, the Recipe Bank and the slot-editor picker all use. A new `tags.list` read returns only tags linked to at least one pickable recipe, so a tag with no live recipes disappears on its own. v1 has **no management UI**: no rename, merge or delete.
- **Alternatives:** (a) A `text[]` column on `recipes` with a GIN index. One table fewer, but the vocabulary is only whatever `DISTINCT unnest` returns, so case variants and typos build up. A later rename would also mean rewriting every array. (b) A fixed global reference list seeded like `meal_occasions`. Least upkeep, but organising tags are personal to the household and change over time, and the reference seed can only add names, never rename them (DEC-40 notes on `seed-reference`). (c) No tags; rely on name search (DEC-14). That's the status quo the non-goal described.
- **Why it won:** Organising tags ("weeknight", "freezer-friendly", "Sunday") help once the library is too big to recall by name. The non-goal's objection was upkeep, and free-form tags keep that small: a cook tags while editing, with no curation step. The normalised table gives each tag a single row, so a future rename or merge is a one-row change rather than an array rewrite, and case-insensitive matching on create stops the most common drift at the source.
- **Consequences (+):** Additive migration with no backfill. The `household_id` discipline applies as usual (DEC-17). Reuses the combobox primitive, `withTransaction`, `pickableRecipesWhere` and the existing list cursor. Tag filtering is an `EXISTS` subquery, so keyset pagination is unaffected.
- **Consequences (−):** With no management UI, a mistyped tag stays in the vocabulary until an admin runs SQL, although it drops out of `tags.list` once no live recipe uses it. Unlinked tag rows are never cleaned up. Drafts must carry tags, so older drafts without them need a tolerant parser. A stale client bundle will lack the field until it reloads.
- **Revisit when:** Tag drift (near-duplicates, typos) makes the filter list noisy; that's the trigger for rename/merge. Also revisit if tags go unused after a couple of months, or if dietary tags start needing behaviour (allergen warnings on planned meals), which free-form tags don't provide.
- **Cross-refs:** DEC-14 (name search, which the tag filter combines with), DEC-17 (household scope), DEC-21 (soft-deleted recipes excluded from tag counts via `pickable-recipes`), DEC-49 (plain text), DEC-85 (Recipe Bank `lg+` only; the slot-editor picker carries the filter below `lg`); FEAT-21 (recipe editor, combobox primitive); non-goal: "Dietary filters and allergen tracking" (adjacency note updated: dietary tags are allowed as free-form tags; allergen tracking and exposure warnings are not built).

### DEC-98 — The recipe page scales amounts to a chosen number of portions, for display only, held in the URL

- **Chosen:** The recipe detail page gets a portions stepper beside the Ingredients heading: whole numbers from 1 to 50, plus "Reset to N" back to `baseServings`. The chosen number lives in an optional `?servings=` search param, validated by a new `recipeSearchSchema` in `/shared/src/schemas/recipe-search.ts`. Stepper changes navigate with `replace`, so Back doesn't step through every value. Scaling is a pure frontend helper (factor = servings ÷ `baseServings`) applied to the ingredient list and to the DEC-99 step chips. Nothing is stored and `recipes.get` is unchanged.
  - **Rounding:** when servings equals `baseServings` the page renders exactly as today (`formatQuantity`). Otherwise: `g` and `ml` round to whole numbers from 10 upwards and to 1 dp below 10. `kg` and `l` round to 2 dp. `tsp`, `tbsp`, `cup` and `piece` round to the nearest ¼, shown as a fraction, and never round to 0. `pinch` rounds to a whole number, minimum 1. Any other unit rounds to 2 dp with trailing zeros stripped. Units are never converted (no g → kg).
  - **Planner links:** dish links (`RecipeNameLink`, on the planner and home page) pass `servings = prepared` when `prepared > 0`, so a dish being cooked opens at the portions being cooked. Leftovers rows (`prepared = 0`) link unscaled.
  - **Step text:** never rewritten. While the page is scaled, quantities in step text lose their DEC-95 bold. If any step contains one, a line above the method says those amounts are for the original `baseServings`.
- **Alternatives:** (a) Local `useState`. Lost when the tab reloads, and the planner can't link to a scaled view. (b) A saved per-user or per-recipe preference. A schema change for a number the planner already records per slot. (c) `localStorage`. Silently opens recipes scaled on one device and not another. (d) Scaling on the server via a `servings` input on `recipes.get`. Every tap refetches and adds a cache entry, exposed to the cold-start budget, for data the client already has. (e) Rewriting amounts inside step text with the DEC-95 matcher. Only number-plus-unit amounts match, so "2 eggs" and "divide into 4" would stay unchanged and the reader couldn't tell which numbers were adjusted. (f) Multiplier chips (½×, 2×). They answer "how much bigger", not "for how many people".
- **Why it won:** The shopping list already scales by `prepared ÷ baseServings` (DEC-19, DEC-91). This brings the same arithmetic to the page you cook from. Keeping the number in the URL follows the planner's precedent (DEC-10), survives a phone reloading the tab in the kitchen, and lets the planner open a recipe at the right portions. Doing the maths in the browser makes the stepper instant, and the identity rule means the default view can't regress.
- **Consequences (+):** No schema, API or dependency change. One rounding helper, tested as a table. Every planner dish link becomes a "cook this many" link.
- **Consequences (−):** The page rounds more coarsely than the shopping list (267 g here, 266.7 g there). Older step text that states amounts stays at the original portions; only the note and the DEC-99 chips cover it. Rounding to ¼ can be a few percent out on small spoon amounts. The rounding rules key on the seeded unit names, so a new or renamed unit falls back to 2 dp.
- **Revisit when:** A unit's rounding reads wrong in practice and needs its own rule, or the household wants a default other than `baseServings` when opening a recipe outside the planner.
- **Cross-refs:** DEC-10 (state in URL search params), DEC-18 (no unit conversion), DEC-19 (whole-recipe quantities + `baseServings`), DEC-91 (`prepared` drives the planner link), DEC-95 (quantity bold dropped while scaled), DEC-99 (step chips scale with the same helper); FEAT-31 (planner dish links); non-goal: "Per-serving recipe ingredient entry" (unaffected: entry stays whole-recipe; this is display only).
- **Amended (2026-11-30): step text is stripped of ingredient amounts once.** Amounts written into step text don't scale, so on a scaled page they contradicted the DEC-99 chips. A one-off data migration removes every fixed amount from existing steps, in figures or words ("200g", "half a lemon", "a tin"), and puts "the" in its place. A step that uses part of an ingredient says so relative to the recipe's total ("half the lemons"). Times, temperatures, sizes and cut-into counts stay. Regex matching couldn't tell "2 eggs" from "divide into 4" reliably, so a model proposed each rewrite offline from the step, its tags and the recipe's totals (`backend/scripts/step-amounts/`). A second, independent model review flagged the least certain rewrites, the household checked them and approved the set, and the migration applies only the approved rows, each guarded on its exact old text. The recipe import follows the same rules and puts the amounts in the step's ingredients. Hand-typed step text is still saved as written, so the "amounts are for N portions" line above the method stays for that case. Step text is still never rewritten at display time.

### DEC-99 — Method steps list the ingredients they use, with optional per-step amounts, linked by household ingredient

- **Chosen:** A new table, `recipe_method_ingredients`: `method_step_id` (FK → `recipe_method`), `ingredient_id` (FK → `ingredients`), and `quantity numeric(10,3) NULL` (CHECK `quantity IS NULL OR quantity > 0`), with PK `(method_step_id, ingredient_id)`. A link points at the household's ingredient, not at a `recipe_ingredients` row, because the ingredient and method writes are both full replaces that give every row a new id on each save. A per-step amount is in the ingredient's one enforced unit (DEC-18); blank means "not stated".
  - **Writes:** links ride on the existing `replaceMethod`. Each step carries `ingredients: { ingredientId, quantity | null }[]`, written in the same transaction as the steps. `replaceMethod` rejects a save where an ingredient's stated step amounts add up to more than its total across the recipe's saved lines, with a domain error naming the ingredient. A link to an ingredient that isn't in the saved lines yet is accepted, and is hidden on the recipe page until it is. `replaceIngredients` deletes links to any ingredient no longer in the recipe, in the same transaction, and is never blocked by step amounts. Deleting a household ingredient also clears any step link left on it, so a link the page can't show never blocks the delete.
  - **Recipe page:** each step's ingredients appear as chips below the step text, in ingredient-list order. A stated amount shows as entered. A blank amount shows what's left of the recipe total if it's the only blank step for that ingredient; otherwise the chip shows only the name. Optional ingredients are marked "(optional)". Chips scale with DEC-98. There are no ingredient images and no chips in the Plan ahead summary.
  - **Editor:** each step shows its linked ingredients as chips, each with an amount field (blank means "what's left") and a remove button. Unlinked ingredients the text mentions appear as dashed "+ Name" chips to tap, and a "+ Ingredient" select offers the recipe's other ingredients. The editor offers the ingredients as the Ingredients section currently shows them, unsaved edits included, and leaves links to an ingredient that's no longer there out of the save. Saving Method is blocked by the same over-total rule, checked against those on-screen totals; the warning shows live under the steps.
  - **Suggestions:** which ingredients a step uses comes from DEC-95's name matching plus a fallback on the last word of a name when no other ingredient in the recipe shares it ("potatoes" → Sweet Potato). Amounts come from an amount written next to the name in the ingredient's unit ("50 g butter"). "Half the X" suggests half the total, and "the rest of X" / "the remaining X" leaves the amount blank. A step whose chips haven't been edited by hand follows its text as you type, including steps loaded with no links. Once a step's chips are edited, or it was saved with links, its chips never change on their own; newly mentioned ingredients only appear as dashed suggestions.
  - **Existing recipes:** links are filled once by a PL/pgSQL block inside the migration that creates the table. Matching uses whole names, plurals and the last-word fallback, with longer names claiming their text first. Amounts are left blank.
- **Alternatives:** (a) Work out the links from step text whenever the page renders. Needs no schema, but "potatoes" vs Sweet Potato, "drained tuna" vs Tinned Tuna and "mayo" vs Mayonnaise all miss, and "black pepper" would tag a Pepper ingredient. Kept as the suggestion engine, not the source of truth. (b) Link to the exact `recipe_ingredients` line. Needs `replaceIngredients` rewritten to update rows in place, and a new line couldn't be tagged on a step until Ingredients was saved. Its only gain, telling "onion, sliced" from "onion, diced", is small. (c) Placeholders in step text (`{{ingredient:12}}`). That's markup in stored text, against DEC-49. (d) The whole-line amount on every chip. An ingredient used in two steps would read as double. (e) A warning instead of a block for over-total amounts. The user chose to block.
- **Why it won:** Chips put "how much of what" next to the step that uses it. They come from structured data, so they scale correctly with DEC-98 where step text can't. Linking by household ingredient survives both full-replace writes without changing either. A blank amount that resolves to "what's left" stays right when the recipe total is edited, where a copied number would go stale.
- **Consequences (+):** Step text stays plain (DEC-49). The shopping list, plant points and aggregation are untouched; links are display data only. No new dependency.
- **Consequences (−):** When a recipe lists the same ingredient on two lines (DEC-20), a step can't say which line it uses, so its chip shows the ingredient without a preparation. Lowering an ingredient total and saving Ingredients on its own can leave step amounts over the total until Method is fixed and saved. The one-off fill is best-effort SQL, so it can differ from the editor's matching. Matching is English-only and misses nicknames. Drafts must carry chips, so older drafts need a tolerant parser. A stale client bundle fails `replaceMethod` validation until it reloads (as with DEC-94 and DEC-96).
- **Revisit when:** Repeated-ingredient lines become common enough that the missing preparation matters (option b). Also revisit if nickname misses are frequent (ingredient aliases) or chips go unused.
- **Cross-refs:** DEC-18 (one unit per ingredient), DEC-19 (whole-recipe totals the chips draw from), DEC-20 (repeated ingredient lines), DEC-49 (plain text), DEC-94 and DEC-96 (other per-step data on the same write), DEC-95 (matcher reused for suggestions), DEC-98 (scaling); FEAT-21 (recipe editor); non-goal: "Cook-mode timers, hands-free advance and shared progress" (not entered: steps stay a static list on the recipe page; DEC-116 later added cook mode, which walks through them one at a time).

### DEC-100 — The recipes page filters by tag, source, time and ingredient, from one row of filter buttons, with its state in the URL

- **Chosen:**
  - **Filters:** `recipes.list` gains `sourceIds`, `ingredientIds`, `maxTotalTimeMins` and `maxActiveTimeMins`. They combine with each other, with the tag filter and with the name search. A recipe has one source, so picking several sources shows recipes from any of them. Ingredients match recipes that use every picked ingredient, one `EXISTS` per ingredient as with tags. Optional lines count, and a serving variation also matches on its base recipe's lines (DEC-23). The times are upper limits that include the limit itself; a recipe with no time recorded is left out while that filter is set. A filter takes up to 20 sources and up to 10 ingredients.
  - **Options:** two new reads, `recipes.listSources` and `recipes.listIngredients`, return only the sources and ingredients on at least one recipe the page lists (default `pickableRecipesWhere`). The ingredient read counts a base's lines for its variations, as the filter does, so every option it offers finds a recipe. Tags keep `listTags`.
  - **UI:** a row of filter buttons (Tags, Source, Total time, Active time, Ingredients), each opening a popover:
    - Tags and Source are checklists.
    - The two times are separate single-choice lists: Any, or up to 15, 30, 45, 60, 90 or 120 min.
    - Ingredients uses the searchable combobox (cross-cutting #6), with picked ingredients shown as removable chips.

    A filter's button fills in once set and names its value ("Source: Mob Kitchen", "Tags: 2 selected", "Total time: up to 30 min"). Each panel has a Clear button, and "Clear filters" resets them all but keeps the name search. Tags, Source and Ingredients are hidden when there's nothing to pick. This replaces DEC-97's tag toggle row on the recipes page only. The Recipe Bank and slot-editor picker keep the toggle row and get no new filters.
  - **State:** the recipes page's name search and filters move into its URL (`?q=&tags=&sources=&ingredients=&maxTotal=&maxActive=`), checked by `recipeListSearchSchema`, which drops a bad value rather than failing the page. They survive opening a recipe and pressing Back. Changes replace the history entry. This amends DEC-97's `useState` for the recipes page.
- **Alternatives:** (a) One "Time" filter holding both limits. The user wanted them separate. (b) Keep the tag toggle row and add more rows of toggles. That doesn't work for ingredients, and rows of toggles push the recipes down the page. (c) Offer every household ingredient through `ingredients.list`. No new read, but it offers ingredients that can't match. The user chose in-use only. (d) Match a serving variation on its own lines only. Simpler SQL, but "chicken" wouldn't find chicken tacos built on a pulled-chicken base. The user chose to include the base's. (e) An exclude mode ("without mushrooms"). The user declined it, and it edges towards the allergen non-goal. (f) Keep filter state in `useState` as DEC-97 did. Back from a recipe would then lose the search and every filter. (g) A Radix radio group for the times. It would be a new dependency for what native radios already do.
- **Why it won:** Ingredient and time are the questions a cook asks when choosing ("what uses up the leeks?", "what's ready in 30 minutes?"), and source answers "that Mob Kitchen one". One button shape keeps five filters in a single row that wraps on a phone. Holding them in the URL means the filtered list can be returned to.
- **Consequences (+):** No schema change and no new dependency: `@radix-ui/react-popover` was already installed, and a shadcn `ui/popover.tsx` now wraps it. Every filter is a `WHERE` condition, so keyset pagination and infinite scroll are unchanged. Household scope comes from `pickableRecipesWhere` (DEC-17).
- **Consequences (−):** There are now two tag-filter styles: the popover on the recipes page and the toggle row in the bank and picker. A recipe with no times recorded disappears under a time filter, which may surprise. A filter from an old URL whose option has since gone, such as a deleted recipe's source, still applies until cleared. Its button shows "1 selected", and its chip shows "Unknown ingredient". The URL carries JSON arrays (`?tags=%5B1%2C2%5D`), which aren't pretty.
- **Revisit when:** The bank or picker needs the same filters (reuse the filter bar), an exclude filter is asked for, or untimed recipes are common enough that hiding them under a time filter confuses people.
- **Cross-refs:** DEC-10 (URL search params), DEC-14 (name search), DEC-17 (household scope), DEC-21 (soft-deleted recipes excluded via `pickable-recipes`), DEC-23 (variations match their base's ingredients), DEC-49 (plain text), DEC-51 (shadcn/ui), DEC-85 (bank `lg+` only), DEC-97 (amended: recipes-page tag filter UI and state); FEAT-19, FEAT-56; non-goals: "Dietary filters and allergen tracking" (no exclude filter), "Search upgrade path beyond ILIKE + pg_trgm" (unchanged: these are structured conditions, not search).

### DEC-101 — Recipes can carry a stored AI health score from 1 to 10; storage and stale tracking come first, hidden from the UI until scoring is built

- **Chosen:** A new table, `recipe_health_scores`, with one row per scored recipe: `recipe_id` (PK, FK → `recipes`, `ON DELETE RESTRICT`), `score smallint` (CHECK 1–10), `summary text NULL`, `model text`, `scored_at timestamptz` and `is_stale boolean DEFAULT false`. No row means "not scored". A later feature will produce scores by having an AI model read the recipe. This decision covers only the storage, the reads and the stale tracking.
  - **Reads:** `recipes.list` returns `healthScore: { score, isStale } | null` on each item, and `recipes.get` adds `summary` and `scoredAt`. Nothing in the UI reads them yet. The badge ships with the scoring feature: on the recipe card and the recipe page, labelled as an AI estimate, and muted with "out of date" when stale.
  - **Going stale:** an edit that changes what the score was based on marks it stale; it is never deleted. Those edits are:
    - the ingredient lines (`replaceIngredients`)
    - the step text (`replaceMethod`)
    - `baseServings` or a nutrition value (`updateHeader`)
    - the base a serving variation points at (`setServingVariationFields`)

    Editing a base also marks its variations, which are scored with the base's ingredients and method. The writes compare old and new inside their transaction, because Save & Finish re-sends unchanged ingredients and method. Name, description, image, tags, times, cost, source, tips, safety notes, prep-ahead marks and per-step amounts don't mark it. The helper is `backend/src/lib/health-score-staleness.ts` (cross-cutting #21).
  - **Writing scores:** no procedure yet. The scoring feature writes the row and clears `is_stale`.
- **Alternatives:** (a) Compute the score on read, like plant points (DEC-32). A model call is slow, costs money and can give a different answer each time, so it can't run on every read. (b) Columns on `recipes`. Writing a score would bump `date_last_updated` through `$onUpdate` (DEC-16), so scoring would look like an edit, and the model's details don't belong on the recipe. (c) Clear the score on edit instead of marking it stale. The user chose to keep the old score, marked out of date. (d) A 0–100 scale. False precision for a model's judgement, and less consistent between runs. (e) A–E letters. They look like the official Nutri-Score, which is a fixed formula; this score isn't. (f) Store a hash of the scored content and compare it on read. Exact, but every list read would need each recipe's ingredients and method.
- **Why it won:** The household wants a quick health signal per recipe, broader than plant points. Settling the storage and the stale rules first leaves the scoring feature with only the model call, the write and the badge.
- **Consequences (+):** Additive migration with no backfill. No user FK, so account deletion (DEC-29) is unchanged. Household scope comes through the join to `recipes` (DEC-17), as for `recipe_tag_links`. Users see no change until scoring exists.
- **Consequences (−):** Four write paths have to call the helper, and any new path that changes ingredients or method must too. Editing a household ingredient (renaming it, or changing `is_plant`) doesn't mark the recipes that use it. The score is an AI judgement and can be wrong; the summary is model-written plain text (DEC-49). There's no `updated_at`; `scored_at` covers it, as with the other recipe child tables. Sending recipe content to a model provider is a new external data flow, to be settled with the scoring feature.
- **Revisit when:** The scoring feature is specced: provider, where it runs given auto-stop (DEC-64), prompt and rubric, cost, and the write procedure. Also revisit if stale flags fire on edits that don't matter, or miss ones that do.
- **Cross-refs:** DEC-16 (`$onUpdate`), DEC-17 (household scope), DEC-21 (soft-deleted recipes keep their score), DEC-23 (variations), DEC-29 (account deletion), DEC-32 (contrast: plant points are computed, never stored), DEC-34 (`withTransaction`), DEC-49 (plain text), DEC-64 (auto-stop), DEC-102 (nutrition edits mark the score stale); FEAT-57; non-goals: "AI / LLM features" and "Nutrition tracking against goals" (adjacency notes amended).
- **Amended (2026-10-03) by DEC-104 and DEC-109.** Anthropic is the first provider, through `@anthropic-ai/sdk` as for Recipe Import. Scoring gets its own swappable seam in the DEC-109 style: a `RecipeScorer` with its own adapters and `HEALTH_SCORE_ADAPTER` / `HEALTH_SCORE_MODEL` config. The scoring feature still chooses its own model, prompt, rubric and write procedure. Nutrition may now be an Estimate (DEC-106), and the scorer can read `nutrition_is_estimated`.
- **Amended (2026-10-07) by DEC-112.** Scoring is specced as FEAT-66 to FEAT-70.
  - The table gains `suggestion text NULL` for the Suggestion (`CONTEXT.md`), and `recipes.get` returns it with the summary.
  - The badge reads "AI health score", not "AI estimate", because a Health Score isn't an Estimate.
  - The scoring mutation writes the row and clears `is_stale`, and discards a result whose recipe changed while it was being scored.
  - Renaming a household ingredient or changing its unit now puts the scores of the recipes using it out of date (FEAT-68), closing the gap named under Consequences (−).
  - The provider, where scoring runs given auto-stop, the rubric, the cost and the data flow are settled in DEC-112.

### DEC-102 — Recipes show and edit per-serving nutrition: calories in whole kcal, gram values to 2 decimal places

- **Chosen:** The eight per-serving nutrition columns (calories, fat, saturates, carbs, sugars, fibre, protein, salt) are now shown on the recipe page and edited in the recipe editor.
  - **Storage:** calories stay `smallint` (whole kcal). The seven gram values moved from `smallint` to `numeric(6,2)` in migration `0021`, because salt is usually under 2 g and UK labels give it to 0.01 g below 1 g. Drizzle's `numeric` number mode keeps them `number | null` on the wire. Zod accepts whole kcal from 0 to 32767, and grams from 0 to 9999.99 with at most 2 decimal places.
  - **Recipe page:** a "Nutrition per serving" section after the ingredients lists the recorded values in UK front-of-pack order, with units (410 kcal, 0.45 g). Missing values are left out and a zero is shown. The section is hidden when nothing is recorded. The values are per serving, so the portions stepper (DEC-98) doesn't change them.
  - **Editor:** the Details section gets a "Nutrition per serving" group of eight optional number fields, saved by `updateHeader` with the other header fields. A blank field saves as no value.
  - **One list:** field order, labels and units come from `frontend/src/lib/nutrition.ts`, shared by the page and the editor.
- **Alternatives:** (a) Scale nutrition with the portions stepper. The values are per serving, so scaling them would be wrong; only totals would scale, and no one asked for those. (b) Show "—" for missing values. Most recipes would show a row of dashes. (c) Send grams as strings, like cost and quantities. Number mode avoids parsing for values that are only displayed. (d) A separate nutrition page or tab. More navigation for eight numbers.
- **Why it won:** The columns have existed since the recipes schema but had no screen, so they could only be set through the API. Whole grams couldn't hold typical salt or saturates. Showing the values next to the ingredients answers "how heavy is this?" while choosing a recipe.
- **Consequences (+):** No new dependency. The scoring feature (DEC-101) gets real nutrition to read where a household has entered it.
- **Consequences (−):** Entry is manual: values come from the recipe source or a label, and nothing checks them against the ingredients. Migration `0021` fails if a stored gram value is 10,000 or more.
- **Revisit when:** Nutrition is wanted per day or per plan (which edges into the tracking non-goal), or values need working out from the ingredients.
- **Cross-refs:** DEC-19 (whole-recipe quantities; nutrition is per serving), DEC-49 (plain text), DEC-98 (the stepper doesn't scale nutrition), DEC-101 (nutrition edits mark a health score stale); FEAT-21 (editor), FEAT-58; non-goal: "Nutrition tracking against goals" (unchanged: no targets or intake tracking).
- **Amended (2026-10-03) by DEC-106.** Nutrition can now come from a Recipe Import as an Estimate. A new `recipes.nutrition_is_estimated` flag labels it on the recipe page until the cook unticks it in the editor.

### DEC-103 — Recipe Import: a model transcribes an existing recipe into a proposal, and nothing is saved until a cook approves it in Import Review

- **Chosen:** A cook can start a recipe from an **import input** instead of a blank form: pasted text, 1–4 images (screenshots, photos or scans), or a web link. A model turns the input into a proposal: a full recipe (header, ingredient lines, method, tags) in the Larder's own structure. The proposal opens in **Import Review**, where the cook checks it against the input, corrects it, and presses "Create recipe". The recipe doesn't exist until then. The terms are defined in `CONTEXT.md`.
  - **One recipe per import.** If the input holds several, the model returns their names, the cook picks one, and a second call imports it.
  - **Failures save nothing.** Not a recipe, or a model refusal: domain error `IMPORT_NOT_A_RECIPE`. A timeout or provider error: try again. A partial or partly illegible input still gives a proposal; the gaps become Estimates or empty sections, flagged in Import Review.
  - **v1 limits:** no re-run inside Import Review (discard and start again); standalone recipes only, never `is_base` or `base_recipe_id` (DEC-23); no import while offline; no automatic health scoring (DEC-101).
  - **Delivery:** five features, in order: groundwork (FEAT-59), the reader and import procedures for pasted text (FEAT-60), the Import page and Import Review (FEAT-61), images (FEAT-62) and web links (FEAT-63).
- **Alternatives:** (a) Keep the non-goals and enter recipes by hand. (b) Auto-create the recipe with a "needs review" flag. Unreviewed recipes would reach the picker, which `pickable-recipes` can't tell apart, and ingredient matching would have to be fully automatic. (c) Include **Recipe Generation** (a model inventing a recipe from an idea) in the same feature. There's no original to check against, so review means judging the cooking rather than the transcription, which sits closer to the recommendations non-goal. Deferred to its own feature. (d) A deterministic scraper for links and OCR for images. Both stop at text, and structuring the ingredient lines is the hard part, which is what a model does well.
- **Why it won:** The non-goals rejected import because structuring ingredient lines was the hard part and the one-unit rule meant reviewing conversions anyway. Models now do the structuring well. The review stays, and Import Review is where it happens. Manual entry was the main cost of adding a recipe.
- **Consequences (+):** Most of the typing goes. The cook stays in control: nothing reaches the planner, the shopping list or the household's ingredient list without a save.
- **Consequences (−):** A model provider sits on the request path for one feature, and recipe content leaves the app (DEC-104). A proposal can be wrong in ways that look right, and Import Review is only as good as the cook's check. Two non-goals are removed and a third is narrowed.
- **Revisit when:** Cooks routinely save imports without changing anything (Import Review could get lighter), or routinely correct the same kind of mistake (the prompt or model needs work). Recipe Generation and a PWA share target are the named follow-ups.
- **Cross-refs:** DEC-18 and DEC-105 (units), DEC-21, DEC-23, DEC-49, DEC-101, DEC-104 to DEC-110; FEAT-59 to FEAT-63; non-goals: "Recipe import from URLs" and "Photo recognition / OCR of cookbooks" (removed), "AI / LLM features" (adjacency note amended).
- **Amended (2026-10-04) after FEAT-62.** An image import takes 1–8 images instead of 1–4, so a recipe that runs over more pages fits in one import. The 75-second limit (DEC-104), the 10 MB per-image cap and the per-user rate limit, which counts imports rather than images, are unchanged. Accepted with it: a longer read comes closer to 75 seconds (the only measurement is four screenshots in 36.4 s), and every extra image is uploaded and kept as an Original (DEC-107).
- **Amended (2026-10-05) by DEC-111.** The import inputs gain the **Document**: a PDF, plain-text, Markdown or HTML file, one per import, never mixed with images. One recipe per import still holds, and a Document holding several goes through the pick. Importing many recipes at once is a non-goal ("Bulk recipe import"). Delivery adds FEAT-64 (text and saved web pages) and FEAT-65 (PDFs).
- **Amended (2026-10-07) by DEC-112.** The v1 limit of no automatic health scoring is lifted: "Create recipe" is followed by an automatic score, as Save & Finish is.

### DEC-104 — Imports run in one synchronous tRPC mutation with a 75-second limit; the first reader is Claude Opus 5.5 through the Anthropic SDK

- **Chosen:** Anthropic provides the first Recipe Import adapter behind the swappable reader seam (DEC-109), and is the first provider for the health score when that's built (DEC-101). New dependency `@anthropic-ai/sdk`, which ships ESM (DEC-01), and `ANTHROPIC_API_KEY` in `config.ts`.
  - **Model:** starts as `claude-opus-5-5`, set by `RECIPE_IMPORT_MODEL` (DEC-109). Effort is set explicitly and tuned against the eval set. Inside the Anthropic adapter, output uses the SDK's structured outputs, because this model rejects forced tool choice.
  - **Synchronous:** the import is one tRPC mutation. The server prepares the input, calls the reader, normalises the result, writes it into an Import Review draft (DEC-108) and returns the draft id. A hard 75-second timeout keeps it under Cloudflare's 100-second origin limit (DEC-72). A request in flight keeps the Fly machine awake, so auto-stop (DEC-64) is unaffected. The mutation stays on `httpBatchLink` (cross-cutting #16).
  - **Guardrails:** a per-user limit on the import mutation through the existing rate-limit plugin, and a monthly spend cap set in the provider's console. No quota table.
  - **Logging:** metadata only, to Pino → Axiom with `reqId` (DEC-77): input kind, image count, the adapter and model, input and output tokens, latency, and the outcome or domain error code. The procedure logs the usage the reader returns; adapters never log. Prompt content and model output are never logged and never attached to Sentry events (DEC-76).
  - **Untrusted input:** a web page or photo can carry text aimed at the model. The model gets no tools, its output is normalised against the schema (DEC-109), and nothing is saved without Import Review, so the worst case is a strange draft.
  - **Tests:** backend tests and e2e run on the `fake` adapter, and the database stays real (DEC-56). A manual eval set of about ten real inputs is run on demand through real adapters, not in CI, to check prompt and model changes against the time limit.
- **Alternatives:** (a) OpenAI or Gemini as the first adapter. (b) Claude Sonnet 5.5: faster and about half the price, but handwriting and cookbook photos are where a misread costs the cook the most review time. The rough cost is 10–15p per import on Opus 5.5, so pennies a week either way, and switching later is a config change. (c) A background job with a `recipe_imports` table and polling. It survives the app closing, but it needs a table, and with no request in flight auto-stop can stop the machine mid-job. (d) Streaming over SSE or tRPC subscriptions, which changes the link setup.
- **Why it won:** Opus 5.5 is the strongest current reader of handwriting and photos, and the cost is negligible at household volume. A synchronous call needs the least machinery, and both the auto-stop and Cloudflare limits allow it.
- **Consequences (+):** No new table or worker. Changing the model is a config change, and changing the provider is a new adapter (DEC-109).
- **Consequences (−):** Recipe content, photos and the household's ingredient, tag and source names go to the provider. A slow import holds a request open for up to 75 seconds, and closing the app mid-import loses it (nothing was saved). The same input can give slightly different proposals. The eval set is manual, so a regression only shows when someone runs it.
- **Revisit when:** Real imports come close to 75 seconds (try lower effort or Sonnet 5.5, then a background job). The spend cap is hit.
- **Cross-refs:** DEC-01, DEC-49, DEC-56, DEC-64, DEC-72, DEC-75, DEC-76, DEC-77, DEC-101, DEC-103, DEC-108, DEC-109; FEAT-60, FEAT-82; cross-cutting #16.
- **Amended (2026-10-04) at FEAT-60 kick-off.**
  - Effort comes from `RECIPE_IMPORT_EFFORT` (default `medium`), so it moves with the model without a code change.
  - The `anthropic` adapter turns on Anthropic's server-side refusal fallback (`fallbacks: "default"`). A classifier refusal is re-run, in the same call, on the model Anthropic recommends for its category; a recipe tripping one is almost certainly a false positive. The draft and the logs record the model that answered. A refusal from the whole chain is still `IMPORT_NOT_A_RECIPE`.
  - The per-user limit is 14 imports an hour.
  - The eval set and its runner move to FEAT-82, which also compares Opus 5.5 with Sonnet 5.5 on the same inputs. A desk comparison found no head-to-head data on reading text or handwriting; Sonnet 5.5 is half the price and faster, but its fallback doesn't cover `bio` or `general_harms` refusals.
  - The SDK adds about 0.8 MB to the server bundle. Worth checking against the cold-start budget (DEC-64, FEAT-52) after the first deploy.
- **Amended (2026-10-04) after the FEAT-62 deploy.**
  - The `anthropic` adapter no longer uses structured outputs: the prompt describes the reply instead (DEC-109 amended). Every import in production had been refused with a 400.
  - A request the provider refuses for a reason trying again can't fix (a 4xx other than 408, 409 or 429: a bad request, key or model) is `IMPORT_REQUEST_REJECTED`, a server error that reaches Sentry, not "try again". Its log line also carries the provider's error type, its validation message (up to 500 characters) and its request id. The message says what was wrong with the request; prompt content and model output are still never logged.
- **Amended (2026-12-20) by DEC-119.** Each usage line is also saved as a row in `model_usage`, with an estimated cost. It's still metadata only, and still not a quota.
- **Amended (2026-12-23).** The import eval set moves from FEAT-82 to FEAT-87, and the runner stays in FEAT-82. The set compares Opus 5.6 with Sonnet 5.6, released on 2026-12-21, instead of the 5.5 models. There's no Opus 5.5 baseline run. The import model stays Opus 5.5 until FEAT-87's results set it.

### DEC-105 — The model matches ingredient lines to household ingredients and proposes quantities in each ingredient's unit; the cook approves the conversion

- **Chosen:** With the input, the model receives the household's ingredients (id, name, unit), the categories, units, prep types, tags and sources. For each ingredient line it proposes:
  - a household ingredient, or a **new ingredient** (name, category, unit, `isPlant`, shelf life) when nothing matches;
  - a quantity **converted into that ingredient's one unit** ("2 tbsp olive oil" → olive oil, 30 ml), marked as an Estimate when the conversion is approximate ("1 onion" → onion, 150 g);
  - a nominal quantity, marked as an Estimate, for a line that has none ("salt to taste" → salt, 2 g), because `quantity` is NOT NULL;
  - a prep type, and `isOptional` only when the original says "optional".

  Import Review shows the original line under each proposed row. The original text isn't stored on the recipe.
  - **New ingredients and sources are proposals held in the draft.** They're editable in place and created in the same transaction as the recipe on "Create recipe" (DEC-108). Any row can be switched to an existing ingredient through the combobox (FEAT-21), which catches near-duplicates the model missed. A recognised publication is matched to a Source or proposed as a new one in the same way.
- **Amends DEC-18:** "users convert manually on entry" becomes "users approve a proposed conversion on import". The rule itself is unchanged (one unit per ingredient, no conversion table), and nothing about the conversion is stored.
- **Alternatives:** (a) The model extracts raw lines; matching by trigram search and conversion by the cook. That keeps DEC-18 to the letter but leaves most of the typing. (b) The model extracts and converts, and code does the matching: one judgement split across two places for no gain. (c) For new ingredients, the existing inline create dialog, one per ingredient, created at once: six dialogs for a new cuisine, and abandoned imports leave ingredients behind. (d) Block saving until unmatched lines are mapped by hand. (e) Allow a NULL quantity: a schema change that reaches into shopping aggregation.
- **Why it won:** Matching and converting are where manual entry spends its time, and the model has the context to do both. Showing the original line keeps every conversion checkable. Creating new ingredients with the recipe means an abandoned import changes nothing shared.
- **Consequences (+):** Shopping aggregation is untouched: every saved line is still one ingredient in its one unit. Discarded imports leave no ingredients or sources behind.
- **Consequences (−):** A wrong conversion that looks plausible (30 ml instead of 45 ml) gets through if the cook doesn't check. Nominal quantities for "to taste" lines put small amounts of salt and pepper on the shopping list. "Create recipe" must handle a new ingredient whose name was taken after the import (`INGREDIENT_NAME_TAKEN`, DEC-35).
- **Revisit when:** Cooks often correct the same conversions (a household hint list in the prompt may help), or near-duplicate ingredients start to build up.
- **Cross-refs:** DEC-14, DEC-17, DEC-18 (amended), DEC-19, DEC-35, DEC-103, DEC-106, DEC-108; FEAT-21, FEAT-36, FEAT-60, FEAT-61.

### DEC-106 — An import fills every field it can and marks what it estimated; cost and image stay blank, and estimated nutrition stays labelled after save

- **Chosen:** The model fills every recipe field the input supports, and supplies the rest as **Estimates** where it can: description, `baseServings`, active and total time, nutrition per serving, tips and safety notes, per-step ingredient amounts (DEC-99) and prep-ahead marks (DEC-96). Import Review marks each Estimate.
  - **Never filled:** cost per serving, because the model has no price data and the cost non-goal keeps that field manual; and the recipe image.
  - **Tags** come from the household's existing tags only (DEC-97).
  - **Nutrition stays labelled.** New column `recipes.nutrition_is_estimated boolean NOT NULL DEFAULT false`. An import sets it when any nutrition value is still marked as an Estimate at "Create recipe" (DEC-108). While it's set, the recipe page heads the section "Nutrition per serving · estimated". The editor shows it as a checkbox by the nutrition fields, which the cook unticks after checking a label. Manual entry leaves it false. Changing only the flag doesn't mark a health score stale.
  - Every other Estimate exists only in Import Review. Once saved, it's ordinary data.
- **Alternatives:** (a) Transcribe only: leave blank whatever the input doesn't state. (b) Structure, don't invent: infer step links, prep-ahead marks and tags, but never estimate nutrition, times or tips. The user chose to fill everything. (c) Flags only in Import Review, for nutrition too. No schema change, but an estimated 410 kcal would then look like one copied from a label, for good. (d) Track estimates for every field: a list of field names that every edit path keeps up to date, for fields whose mistakes show up when cooking.
- **Why it won:** The aim is to cut typing, so an import should leave as little blank as possible. Nutrition is the one field where a guess passes for a fact and feeds another estimate (DEC-101), so it alone keeps its label.
- **Consequences (+):** One column and an explicit toggle, with nothing inferred from edit history.
- **Consequences (−):** Estimated times, tips and safety notes become ordinary data after save, and a model-written safety note can be wrong with no label on it. The flag depends on the cook unticking it, so it can outlast a check that did happen.
- **Revisit when:** Estimates other than nutrition turn out to mislead after save, or the flag is never unticked in practice.
- **Cross-refs:** DEC-49, DEC-96, DEC-97, DEC-99, DEC-101 (the score reads nutrition), DEC-102 (amended), DEC-103, DEC-105; FEAT-58 to FEAT-61; non-goal: "Cost optimisation and price tracking" (unchanged).
- **Amended (2026-10-04) at FEAT-59 kick-off.** Manual entry starts with the flag off; a cook can tick it for nutrition they estimated themselves. The "Estimated" checkbox shows when creating a recipe as well as when editing one, and `recipes.create` accepts the flag.

### DEC-107 — Import images go from the browser to Cloudinary and are kept as the recipe's Originals; web links are fetched by the backend, JSON-LD first

- **Chosen:**
  - **Images (FEAT-62):** the browser uploads 1–4 images directly to Cloudinary with signed credentials, into a separate `loftys-larder/imports` folder, as for recipe images (DEC-50). The backend passes Cloudinary delivery URLs to the model, with a transformation that caps the size and converts to JPEG, so iPhone HEIC photos work. Import formats: jpg, jpeg, png, webp and heic.
  - **Originals:** on "Create recipe" the import images are kept and linked to the recipe in a new table, `recipe_import_originals` (`recipe_id` FK → `recipes`, `ON DELETE RESTRICT`; Cloudinary `public_id`; `position`). The recipe page offers "View original". An import image never becomes the recipe image automatically. Originals are household data like the recipe: kept when it's soft-deleted (DEC-21) and when the uploader's account is deleted (DEC-29). Pasted text isn't kept.
  - **Discarded imports:** discarding an import deletes its images from Cloudinary. Account deletion's draft step also deletes the images of that user's import drafts, after the transaction commits and best effort. In-progress imports don't expire (DEC-108).
  - **Links (FEAT-63):** the backend fetches the page and uses its schema.org `Recipe` JSON-LD if it has one, otherwise its readable text. The model always does the final mapping, because JSON-LD ingredients are still free text. The fetch allows https only, refuses private, loopback and link-local addresses (checked again after every redirect), and caps size and time. A refused or blocked page (paywall, bot check) gives a domain error suggesting the cook paste the text or a screenshot instead. The link fills `sourceUrl`.
- **Amends DEC-50:** a second signed upload preset for imports, allowing HEIC with its own size limit, and targeted deletion of a discarded import's images through a signed Cloudinary destroy call from the backend. No image bytes pass through Fastify. This isn't the orphan cleanup job, which stays a non-goal.
- **Alternatives:** (a) Images as base64 through tRPC: breaks DEC-50 and Fastify's 1 MiB body limit. (b) The browser calls the model directly, which exposes the API key. (c) Delete import images after save: loses the original a cook may want to recheck an Estimate against, and a handwritten family recipe is worth keeping. (d) The provider's server-side web-fetch tool: no SSRF exposure on our side, but less control, extra cost, and blocked sites stay blocked. (e) Fetch links from the browser: CORS blocks it.
- **Why it won:** Image bytes stay off Fastify, as DEC-50 intends, and the signed-upload code is reused. Keeping originals lets the Import Review check continue after the save. JSON-LD is cleaner input than page text, and most large recipe sites publish it.
- **Consequences (+):** Imported recipes keep a "View original". No image bytes on the API path.
- **Consequences (−):** A new household-scoped table, scoped through the join to `recipes` as `recipe_tag_links` is. Cloudinary storage grows with every image import. The backend makes outbound requests to URLs users supply, so the SSRF guard is security-critical and needs its own tests. Some sites will always refuse a server fetch.
- **Revisit when:** Cloudinary storage becomes noticeable, or a site the household uses often blocks fetches.
- **Cross-refs:** DEC-17, DEC-21, DEC-29 (amended), DEC-50 (amended), DEC-68, DEC-103, DEC-104, DEC-108; FEAT-35, FEAT-62, FEAT-63; non-goals: "Backend proxying of image uploads" and "Cloudinary orphan cleanup job" (unchanged).
- **Amended (2026-10-04) at FEAT-62 kick-off.**
  - Import images may be up to 10 MB, checked in the browser, because `max_file_size` can't be signed below Cloudinary's Pro plan.
  - The import preset makes one JPEG rendition at upload, capped at 2,576 px on the long edge (the reader model's maximum). The reader is sent its delivery URL, and Import Review and "View original" show it, so a HEIC photo works in every browser.
  - Image ids are accepted only from the `loftys-larder/imports` folder, and an image a saved recipe keeps as an Original is never destroyed, whatever a draft says. Autosave sends the proposal back, so its ids can't be trusted further than that.
  - Images upload when the cook presses Import, and the page reuses them for "Try again" and the several-recipes pick. A failed import's images are left as orphans, as DEC-50 accepts.
- **Amended (2026-10-04) at FEAT-63 kick-off.** Full detail in FEAT-63's implementation notes.
  - HTML is parsed with `htmlparser2` (ESM-only, DEC-01), a new backend dependency.
  - The guard checks the link (https, no user name or password, port 443), then every address it would connect to, both in the DNS lookup it hands the socket and once connected. IPv4 refuses every IANA special-purpose range. IPv6 allows only global unicast, which keeps Fly's private network (and so the database) out of reach. Every redirect is checked from the start.
  - Caps: 15 seconds, 5 redirects, 5 MB of HTML after decompression, and 20,000 characters of page content to the reader. One 75-second deadline covers the fetch and the read (DEC-104).
  - The link as pasted fills `sourceUrl`. A page that can't be read, won't be served to the app's User-Agent or isn't HTML gives `IMPORT_LINK_UNREADABLE`, a client error that doesn't reach Sentry. A link the guard refuses gives `IMPORT_LINK_NOT_ALLOWED`.
  - Data flow (cross-cutting #22): a linked page's recipe data or text goes to the provider, as pasted text does. Logs carry its host only.
- **Amended (2026-10-04).** Up to 8 images per import (DEC-103 amended). The uploads still run together and all-or-nothing: if one fails, the ones that succeeded are left as orphans and "Try again" uploads every image again. More images make that likelier. Revisit if failed uploads become common, by keeping the uploads that succeeded.
- **Amended (2026-10-05) by DEC-111.**
  - **PDF Documents** take the image route: browser to `loftys-larder/imports` with their own signed credential, kept as an Original on "Create recipe", and destroyed on discard and after account deletion. `recipe_import_originals` gains `format` (`image` | `pdf`, default `image`), and "View original" opens a PDF in a new tab. The Cloudinary account allows PDF delivery, which free accounts block by default, so the provider can fetch the PDF by URL.
  - **Saved web pages** (HTML Documents) are read with the link path's `readPageContent` without a fetch, so the SSRF guard isn't involved. The source link found in the page is stored, never fetched. Like pasted text, text and HTML Documents aren't kept.

### DEC-108 — Import Review drafts live in `recipe_drafts` with `kind = 'import'`, and "Create recipe" writes the whole recipe in one transaction

- **Chosen:**
  - **Draft kind:** new column `recipe_drafts.kind` (`manual` | `import`, default `manual`). `getNewDrafts` and `delete({ recipeId: null })` act on manual drafts only. Import drafts are read, autosaved and deleted by draft id. The import mutation creates the row, and Import Review autosaves into it as the editor does today. The draft holds the proposal, the Estimate marks, the original ingredient lines and the import input (image public ids, the link, or the pasted text).
  - **Routes:** "New recipe" on `/recipes` offers **Start blank** (`/recipes/new`, unchanged) or **Import** (`/recipes/import`, where the cook chooses an input or resumes an import in progress). Import Review is `/recipes/import/$draftId` and reuses the editor's sections: header fields, ingredient list, method and tags.
  - **Create recipe:** one procedure inside `withTransaction` creates the new ingredients and sources, the recipe, its ingredient lines, method and step links, tag links and Originals, then deletes the draft.
  - **No expiry:** imports in progress stay listed until they're finished or discarded.
  - **Three shapes, one owner each.** The proposal (in `/shared`) is written into the draft once, by the server, as `fields.proposal`. The editor's sections stay owned by the editor: Import Review maps the proposal into them on first open and autosaves them from then on. The create-from-import input (in `/shared`) is sent by the client and validated like any write. The server never reads fields the editor owns.
  - **References by key.** A proposed new ingredient has a key local to the draft. Ingredient rows and step links point at `{ id }` or `{ newKey }`, and the source at `{ id }` or `{ newName }`. Create recipe resolves them inside its transaction.
  - **Estimate marks sit beside the data,** by path: `header.<field>`, `ingredient:<key>.quantity` (as `converted` or `nominal`) and `step:<key>.<field>`. Rows in an import draft carry stable keys, and original lines are held by key too. Editing a field clears its mark. `nutritionIsEstimated` is set if any nutrition mark is left at "Create recipe".
  - **Reader notes:** up to five plain-text notes from the reader, shown at the top of Import Review and never saved.
- **Alternatives:** (a) Turn `/recipes/new` into the full editor for every new recipe, with import pre-filling it. That changes manual creation, which nobody asked for. (b) Create the recipe at once and send the cook to the edit page: the recipe would exist before review (DEC-103). (c) A `kind` field inside the JSON envelope, filtered with a jsonb operator. No migration, but it breaks the "server only enforces the envelope" design. (d) A separate `recipe_import_drafts` table, which duplicates the autosave machinery. (e) Sequential calls to `create`, `replaceIngredients` and `replaceMethod`: a failure halfway leaves a half-made recipe. (f) The server writes editor-shaped sections directly: the editor's draft types would move to `/shared`, and editor changes would need backend deploys. (g) Create recipe reads the draft on the server, parsing fields the editor owns. (h) Negative temporary ids for things not yet created: every component treats an id as real. (i) A boolean beside every field to mark Estimates, changing every editor type.
- **Why it won:** Without a kind, import drafts collide with manual ones. `/recipes/new` loads the most recent `recipe_id IS NULL` draft, and saving a manual recipe deletes every NULL draft the user has. A column fixes both with one filter. A whole-recipe transaction is the only way to keep "nothing exists until save" true.
- **Consequences (+):** Half-reviewed imports survive closing the app. The manual new-recipe flow is unchanged apart from the filter.
- **Consequences (−):** A second way to create a recipe, which has to stay consistent with `create`, `replaceIngredients`, `replaceMethod` and `replaceTags`; their validation and write code should be shared, not copied. `useRecipeDraft` gains a third mode, by draft id. The editor components Import Review reuses take `{ id } | { newKey }` references, a change the edit page mustn't notice.
- **Revisit when:** The manual new-recipe flow is reworked, at which point the two creation paths could merge.
- **Cross-refs:** DEC-16, DEC-29 (drafts are deleted on account deletion), DEC-34, DEC-99, DEC-103, DEC-105, DEC-107, DEC-109; FEAT-21, FEAT-59, FEAT-60, FEAT-61; cross-cutting #4.
- **Amended (2026-10-04) at FEAT-59 kick-off.** A CHECK constraint, `recipe_drafts_import_has_no_recipe`, refuses an import draft with a `recipe_id`. Such a row would load into the edit page as the cook's edits and could block their own draft for that recipe.
- **Amended (2026-10-04) at FEAT-60 kick-off.** Create recipe deletes the draft first inside its transaction, so a second "Create recipe" for the same import waits on that row, finds it gone and rolls back. An existing ingredient's row carries the unit the cook saw and gets the same unit-mismatch check as `replaceIngredients`. A source proposed by name that exists by the time of the save is linked rather than refused. The shared write code lives in `backend/src/lib/recipe-writes.ts`.
- **Amended (2026-10-04) at FEAT-62 kick-off.** Create recipe reads an image import's image ids from `fields.proposal.input` in the draft it deletes, and keeps them as Originals (DEC-107). The proposal is the server's shape, not the editor's, so the rule that the server never reads fields the editor owns still holds.
- **Amended (2026-10-05) by DEC-111.** The input a draft keeps can differ from the input `start` took, and gets its own schema. An HTML Document keeps its file name, source link and readable text, not its markup, which autosave would send back on every edit. A PDF keeps its public id and page count.
- **Amended (2026-12-20) by DEC-119.** "Create recipe" also sends each ingredient row's and step's key, so the server can compare the proposal with what the cook saved and count the corrections. It still reads only the proposal from the draft, never the fields the editor owns.

### DEC-109 — Recipe Import reads through a swappable `RecipeReader` seam, with adapters chosen by config and the rules applied outside the seam

- **Chosen:** The code that turns an import input into a proposal sits behind one interface, `RecipeReader.read(request, signal)`. The names are provisional until kick-off.
  - **Request:** a prepared input (`text`; `images` as Cloudinary delivery URLs; `page` as the URL plus its JSON-LD or readable text), the household's ingredients (id, name, unit), categories, units, prep types, tags and sources, and, when the input held several recipes, the name the cook picked.
  - **Outcome:** an unvalidated proposal candidate, the names of several recipes, or not a recipe. Each carries usage: adapter, model, input and output tokens. Timeout and provider-unavailable are typed errors.
  - **Every adapter must:** stop when the signal aborts, keeping its retries inside the caller's 75-second budget (DEC-104); map its provider's refusals to not a recipe; and never log.
  - **Adapters:** `anthropic`, which owns its prompt and uses the official SDK's structured outputs, and `fake`, which returns canned outcomes for backend tests and e2e. A new provider means a new adapter with its own prompt.
  - **Choosing one:** `RECIPE_IMPORT_ADAPTER` and `RECIPE_IMPORT_MODEL` in `config.ts`, validated by Zod. Swapping is an env change and a restart. Config refuses `fake` in production. The eval runner picks adapters directly, so models can be compared on the same inputs without a deploy.
  - **Before the seam:** the import procedure prepares the input. It produces the image delivery URLs and fetches pages behind the SSRF guard (DEC-107). Adapters never fetch pages.
  - **After the seam:** every candidate goes through one pure function, `normaliseProposal(candidate, household)`:
    1. Validate against the `/shared` proposal schema. A failure shows "try again".
    2. Strip markdown from all text (DEC-49).
    3. An ingredient, tag, source, prep-type, category or unit id that wasn't sent becomes no match on its row. An unknown ingredient becomes a proposed new ingredient by name, and an unknown tag is dropped.
    4. Force cost per serving and image to blank (DEC-106).
    5. Keep the adapter's Estimate marks as given. Nothing is inferred here.
  - **Tracing:** the procedure logs the returned usage (DEC-104), and the import draft records which adapter and model produced it.
  - **The pattern for later model features:** health scoring (DEC-101) gets its own seam in the same style: a `RecipeScorer` with its own adapters and `HEALTH_SCORE_ADAPTER` / `HEALTH_SCORE_MODEL`, built with that feature. The only shared code is a small internal Anthropic client factory (key, timeout defaults), which is a helper, not a seam.
- **Alternatives:** (a) A model id in config only: changing provider would mean a rewrite. (b) A generic model client ("prompt + images + schema → JSON") with one prompt for every provider. Providers differ in how they take images, return structured output and report refusals, and those differences would leak into the shared prompt and its callers. (c) A provider-agnostic library such as the Vercel AI SDK: another dependency that covers only provider swapping and lags provider-specific features such as Anthropic's effort setting. (d) Each adapter prepares its own input: page fetching and the SSRF guard re-implemented per adapter. (e) Adapters validate their own output, so each one can drift from the contract. (f) A runtime switch in the app's settings: a table and UI for something the developer changes rarely. (g) One "AI" seam with a method per feature: adding a feature changes every adapter, and import and scoring couldn't use different providers.
- **Why it won:** The user wants the model and the code that drives it to be swappable. The seam is real from the start, with two adapters: Anthropic in production and Fake in tests and e2e. With validation and reference checks outside the seam, an adapter only has to be good at reading. It can't break the data's rules.
- **Consequences (+):** Changing the model is a config change, and changing the provider is one new adapter. e2e runs without a real provider. The eval set can compare adapters side by side. Household scope (DEC-17) and plain text (DEC-49) hold whatever a model returns.
- **Consequences (−):** The interface has to stay stable, because changing the outcome shape touches every adapter. Each adapter has its own prompt, so prompt improvements don't carry across providers. A provider that can't take image URLs would need its adapter to download images from Cloudinary, which puts image bytes in backend memory. DEC-50 forbids proxying uploads rather than this, but it goes against DEC-50's intent, so weigh it when such an adapter is proposed.
- **Revisit when:** A second real provider adapter is added (check that the interface held), or the interface keeps changing. Two named triggers, recorded in cross-cutting #22: the first model feature that can't finish within one request (most likely the health-score backfill) decides background work against auto-stop (DEC-64); the first that needs streamed output decides the tRPC link change (cross-cutting #16).
- **Cross-refs:** DEC-17, DEC-49, DEC-50, DEC-56, DEC-64, DEC-101, DEC-103, DEC-104, DEC-106, DEC-107, DEC-110; FEAT-60 to FEAT-66, FEAT-82; cross-cutting #16, #22.
- **Amended (2026-10-04) at FEAT-60 kick-off.**
  - The names stand: `RecipeReader.read(request, signal)` and `normaliseProposal`.
  - Adapters return a candidate shaped by `recipeImportCandidateSchema` in `/shared`. It's kept to what structured outputs can express: every key present, no length or range limits, Estimate marks as a list. `normaliseProposal` parses it into the stricter proposal schema.
  - Candidate rows refer to a household ingredient as `{ id, name }`, so an id that wasn't sent still has a name to become a proposed new ingredient by. A proposed new ingredient whose category or unit wasn't sent keeps it as null, and the cook picks one in Import Review.
  - Config adds `RECIPE_IMPORT_EFFORT`, read only by the `anthropic` adapter. Outside production the adapter defaults to `fake`; production must name a real one.
  - The provider-facing JSON schema comes from a shared helper that keeps `enum` and `const`, because the SDK's helper moves them into descriptions and would leave the outcome unenforced.
- **Amended (2026-10-04) after the FEAT-62 deploy.**
  - The `anthropic` adapter no longer uses structured outputs. Anthropic refused the reading schema twice: first for having more than 16 union-typed properties (it had 24), then, once under that, because the compiled grammar was too large. Probes against the live API found the schema right at that undocumented size limit, with no restructuring leaving room for even two more fields.
  - The prompt now carries the same JSON schema, from the same helper, and asks for bare JSON; the adapter reads the object out of the reply even inside a code fence or a sentence. `normaliseProposal` stays the gate, so a malformed reply becomes "try again", as an invalid proposal always has. The reply's shape is no longer guaranteed; FEAT-82's evals measure how often it breaks.
  - The candidate lists nutrition as `{ field, value }` entries, leaving out a field it has no value for, and gives an empty string for a missing description, source link or source detail. The proposal is unchanged.
  - Revisit when Anthropic raises its grammar limits, or when evals show malformed replies are common.
- **Amended (2026-10-05) by DEC-111.** The request gains a `pdf` input (the PDF's Cloudinary delivery URL), which the `anthropic` adapter sends as a document block with a URL source. A `page` input's URL may be null, for a saved web page with no source link. Before the seam, the procedure looks a PDF up in Cloudinary for its page count and refuses one over the cap. Text and Markdown Documents reach the seam as `text`.
- **Amended (2026-10-07) by DEC-112.** The `RecipeScorer` follows this pattern (FEAT-66), with `HEALTH_SCORE_ADAPTER`, `HEALTH_SCORE_MODEL`, `HEALTH_SCORE_EFFORT` and `HEALTH_SCORE_SINCE`. Unlike the reader, its `anthropic` adapter uses structured outputs, because its three-field schema is far below the grammar limit the import schema hit. Scoring existing recipes runs one request per recipe from the browser, so the first named trigger below is settled for scoring with no background work.

### DEC-110 — Model features are allowed when they follow four rules, replacing the AI non-goal's list of exceptions

- **Chosen:** A feature may use a model when it follows these rules:
  1. **The model proposes and a cook decides.** Nothing is saved, changed or chosen without a person. Recipe Import has Import Review. The health score is a label and never picks or changes anything.
  2. **Kept output is labelled.** Model output that stays after the person's decision is marked as AI or as an Estimate wherever a reader could take it for fact, as with the health score's badge and estimated nutrition.
  3. **Deterministic data stays deterministic.** Models never compute shopping lists, aggregation, plant points, shelf life, dates or anything else the app works out by rule. They may propose data that a person then approves.
  4. **Each feature is built to cross-cutting #22:** its own swappable seam (DEC-109), its rules applied outside the seam, metadata-only logging, and its data flow named in its DEC.

  The "AI / LLM features" non-goal now points here. Its exclusions stay: meal-plan suggestions, recipe recommendations, substitution advice and "what can I cook with X". Each would be reversed through the normal non-goal process once a concrete feature is proposed, and judged against these rules.
- **Alternatives:** (a) Keep adding exceptions to the non-goal one at a time. A list doesn't say what the next feature has to satisfy. (b) Drop the exclusions now, without a concrete feature to weigh them against.
- **Why it won:** The user expects more AI features. The rules capture what made Recipe Import (DEC-103) and the health score (DEC-101) acceptable, so the next proposal is judged against principles, not against a list.
- **Consequences (+):** Every model feature proposal faces the same test. The non-goal's reasoning ("two cooks know what they want to eat better than any model does") still guards the exclusions.
- **Consequences (−):** Rule 1 rules out features that act on their own, such as filling a week's plan automatically, unless the rule is revisited. Whether a reader "could take it for fact" in rule 2 is a judgement made per feature.
- **Revisit when:** A proposed feature is worth building but breaks a rule.
- **Cross-refs:** DEC-32 (plant points are computed), DEC-101, DEC-103, DEC-104, DEC-106, DEC-109; cross-cutting #22; non-goal: "AI / LLM features" (now points here).
- **Amended (2026-10-07) by DEC-112 and DEC-113.** The health score's Suggestion narrowly reverses the "substitution advice" exclusion: one suggested change attached to a recipe's Health Score, which the cook decides whether to make (rule 1) and which is labelled AI (rule 2). There's still no standalone substitution feature. The day and plan Health Score is worked out by rule from stored scores (rule 3).
- **Amended (2026-10-25) by DEC-117.** The "meal-plan suggestions" exclusion is narrowly reversed. A planning wizard creates a plan from a Plan Proposal. The cook reviews each slot in Plan Review, and nothing exists until they apply it (rule 1). Proposed meals are badged as AI during review (rule 2). Plant points, balances and Health Scores in review are worked out by rule (rule 3). A Brief may name ingredients to use up, which narrowly reverses "what can I cook with X", within planning only. This rule 1 consequence still holds: a model never fills a plan by itself.

### DEC-111 — Document import: text files import as pasted text, saved web pages are pruned in the browser and read like links, and PDFs go through Cloudinary to the model and are kept as Originals

- **Chosen:** A **Document** (`CONTEXT.md`) is a fourth kind of import input: a PDF, plain-text, Markdown or HTML file (`.pdf`, `.txt`, `.text`, `.md`, `.markdown`, `.html`, `.htm`), one per import. One recipe per import still holds (DEC-103). Each format takes the route that reuses the most of what exists:
  - **Text and Markdown** are read in the browser into an editable text box, where the cook can trim them, and import as pasted text. The first 20,000 characters load, with a notice when the file is longer. A file that isn't valid UTF-8 is read as Windows-1252. Nothing new on the server, and the file isn't kept, as pasted text isn't (DEC-107).
  - **HTML** is pruned in the browser by `DOMParser`, which runs no scripts and loads nothing. Scripts other than JSON-LD, styles, SVG and comments (bar the "saved from url" one) go, and what's left has to fit well inside Fastify's 1 MiB body limit (750,000 characters). The server reads it with `readPageContent`, JSON-LD first, as for a link (DEC-107), without a fetch. `sourceUrl` comes from the page's canonical link, `og:url` or "saved from url" comment, https only and never fetched. The draft keeps the file name, that link and the page's readable text, not the markup. Not kept after save.
  - **PDF** goes from the browser to Cloudinary's imports folder with its own signed credential (pdf only, 10 MB, no transformation). The browser first refuses a password-protected PDF. Before calling the reader, the server looks the upload up through Cloudinary's Admin API, confirms it's a PDF and refuses more than 8 pages (`IMPORT_DOCUMENT_TOO_LONG`). The reader gets the PDF's delivery URL, and Claude reads it natively, as text and page images, so a scanned PDF works. Import Review shows the pages as JPEGs Cloudinary makes. "Create recipe" keeps the PDF as an Original, marked by a new `recipe_import_originals.format` column (`image` | `pdf`), and "View original" opens it in a new tab. Discard and account deletion destroy it, as for import images.
  - **Import page:** a Document mode beside Paste text, Photos and Link. The whole page takes a dropped file in every mode: a Document goes to Document mode and images go to Photos (up to 8). Two Documents, or a Document with images, are refused. Off while offline.
  - **Cloudinary:** the account's "Allow delivery of PDF and ZIP files" setting is on, because the provider fetches the PDF by URL. Recorded in `OPERATIONS.md`.
  - **Data flow (cross-cutting #22):** a text Document, a saved page's recipe data or text, and a PDF's whole content go to the provider, as pasted text, links and images do. Logs carry the input kind, sizes, page count and a source link's host, never a file name or content.
  - **Delivery:** FEAT-64 (text, Markdown and saved web pages), then FEAT-65 (PDFs). The eval runner moves after them (now FEAT-82, after the health score features of DEC-112) and adds PDF and saved-page inputs.
- **Alternatives:** (a) One route for every format, all uploaded to Cloudinary for the server to download: file bytes through the backend for text that fits in a tRPC call anyway. (b) Text and Markdown as their own server input kind with the file name recorded: new server surface for what is pasted text. (c) HTML reduced to text in the browser and sent as pasted text: loses JSON-LD and copies `readPageContent` into the frontend. (d) HTML uploaded to Cloudinary as a raw file. (e) PDF pages turned into JPEGs by Cloudinary and sent down the image path: no delivery setting needed, but the reader loses the text layer, and small print reads worse. (f) PDF text extracted in the browser with pdf.js: fails on scanned PDFs and adds a large dependency. (g) PDFs through tRPC as base64, or downloaded by the backend and sent as base64: breaks the body limit, or puts PDF bytes in backend memory (DEC-50, DEC-109). (h) A page picker for long PDFs, sending the chosen pages as images: handles e-books, but more UI for a case not yet seen. (i) Trusting the page count the browser reads from its upload response: the server can't verify it. (j) Keeping only the PDF's page images as Originals, or not keeping the PDF. (k) Several Documents per import, or a whole collection at once: see the "Bulk recipe import" non-goal.
- **Why it won:** Each format reuses the path nearest to it. A text file is pasted text, a saved page is a linked page without the fetch, and a PDF is uploaded like a photo. Native PDF reading keeps the text layer and still reads scans, and the URL route keeps PDF bytes off Fastify. Keeping the PDF matches photos: it's what a cook rechecks an Estimate against.
- **Consequences (+):** Text and Markdown need no server change. Saved pages get the JSON-LD path, and cover sites that block the link fetcher or sit behind a login. Scanned PDFs work. A PDF Original opens in the browser's own viewer.
- **Consequences (−):** Any PDF or ZIP in the Cloudinary account can be fetched by its URL; uploads are signed and ids are random, so only the app can put one there. A schema change to `recipe_import_originals`, and a stored-input schema that no longer always matches the start input. The 8-page cap is a guess until a real PDF is timed, and a long e-book has to be cut down by the cook. A PDF page costs more tokens and time than a photo (about 1,500–3,000 text tokens plus the page image). One more Cloudinary call per PDF import. A file with 40 recipes means 40 imports.
- **Revisit when:** PDF imports come close to 75 seconds, or the cap refuses PDFs the household uses often (the page picker). Cooks keep importing many recipes from one file (bulk import). A provider adapter can't take a PDF by URL (DEC-109's note on downloading applies).
- **Cross-refs:** CONTEXT.md (Document), DEC-17, DEC-49, DEC-50 (amended), DEC-103 (amended), DEC-104, DEC-107 (amended), DEC-108 (amended), DEC-109 (amended), DEC-110; FEAT-61 to FEAT-65, FEAT-82; cross-cutting #22; non-goal: "Bulk recipe import" (new).
- **Amended (2026-10-05) at FEAT-64 kick-off.** Full detail in FEAT-64's implementation notes.
  - The browser checks a pruned page against both caps, 750,000 characters and 900,000 bytes as JSON, so the server's schema never refuses one the browser let through.
  - A drop of one Document goes to Document mode, and images go to Photos through the picker's own checks. Two Documents, or a Document with any other file, are refused. Drops are ignored while offline, while an import runs and during the several-recipes pick.
  - Text cut to a cap and stored in a draft never ends in half an emoji, because Postgres refuses a lone surrogate in jsonb.
- **Amended (2026-10-05) at FEAT-65 kick-off.** Full detail in FEAT-65's implementation notes.
  - `recipe_import_originals.format` is a pgEnum (`image`, `pdf`), as `recipe_drafts.kind` is, defaulting to `image`.
  - The server checks the PDF's size as well as its format and page count, from the same lookup. A refused PDF is left in Cloudinary as an orphan. An upload that isn't there, isn't a PDF or is too big is a plain bad request; only more than 8 pages has a domain code.
  - The lookup gets 10 seconds of the 75. A timeout or failure is the usual try-again error, and no draft is made.

### DEC-112 — Health scoring: a model scores each recipe from 1 to 10 with a summary and an optional Suggestion, automatically after saves, through a `RecipeScorer` seam

- **Chosen:** The scoring feature DEC-101 left for later. A model reads a recipe and returns a **Health Score**, a short summary and, when it has one, a **Suggestion**. Both terms are defined in `CONTEXT.md`, with **Out of date**.
  - **What the score means:** how healthy one serving is, as eaten, measured against all food, so a light dessert still scores as a dessert. The prompt anchors it to UK guidance: the Eatwell balance, the FSA's traffic-light levels for fat, saturates, sugars and salt per serving, fibre, how much veg, pulses and wholefood a serving holds, how processed the ingredients are, and the cooking method. Plant variety is a minor factor, which the model judges from the ingredient lines. Nutrition marked as estimated (`nutrition_is_estimated`, DEC-106) is trusted less, and a recipe with no nutrition is judged from its ingredients.
  - **What the scorer is sent:** the recipe's name, its kind (standalone, base or serving variation), `baseServings`, its ingredient lines (name, quantity, unit, prep type, optional), its step text, and its nutrition per serving with the estimated flag. A serving variation also sends its base's lines and steps as one base serving per serving (DEC-88, DEC-91). A variation's nutrition is read as covering the whole plate, base included. Optional lines are scored as left out. Description, tags, times, cost, source, tips, safety notes, prep-ahead marks, image and the plant-points count aren't sent. Renaming a recipe still doesn't put its score out of date (DEC-101).
  - **What comes back:** a score from 1 to 10, a summary of up to 300 characters saying what raises and lowers it, and up to one Suggestion of up to 200 characters. A Suggestion is one change that would raise the score while keeping the dish recognisable: a swap, an addition, a cooking-method change or a smaller portion. It's text only, and nothing applies it. A new nullable column, `recipe_health_scores.suggestion text`, stores it. The scorer's normaliser checks every result whatever the adapter: schema, range, lengths, and plain text (DEC-49).
  - **When a score is made:**
    - Automatically, from the browser, once after Save & Finish and once after an import's "Create recipe" (DEC-103 amended). The server says which of the recipe and, for a base, its serving variations need a score, and the browser scores each in turn. Scoring is skipped while offline, and a failure leaves the recipe unscored or out of date.
    - By a cook, with Score or Rescore on the recipe page.
    - In bulk, with "Score them" on Settings (FEAT-67). It covers every recipe that's unscored, out of date, or scored before `HEALTH_SCORE_SINCE`, two at a time, driven by the browser. It stops at the rate limit, and the next run carries on, because a scored recipe drops off the list. This settles cross-cutting #22's named trigger for scoring: there's no background work. A request is always in flight while scoring runs, so auto-stop (DEC-64) never stops the machine mid-score.
    - Never for a recipe with no ingredient lines: there's no model call, and the page says "Add ingredients to get a health score". Never for a soft-deleted recipe, which keeps any score it has (DEC-21).
  - **Writing a score:** one synchronous tRPC mutation per recipe, as an import is (DEC-104), on `httpBatchLink` (cross-cutting #16). Its time limit is 45 seconds, to be confirmed at FEAT-66 kick-off. The procedure reads the recipe's scored content, calls the scorer outside any transaction, then inside `withTransaction` reads the content again and compares. If the recipe changed while it was being scored, the result is discarded and the score stays as it was. Otherwise the row is upserted with `is_stale = false` and the model that answered. Unless the call is a Rescore, a recipe whose score is current gets that score back without a model call, so a repeated trigger costs nothing.
  - **Seam:** `RecipeScorer.score(request, signal)` (DEC-109's pattern), with `anthropic` and `fake` adapters. Config in `config.ts`: `HEALTH_SCORE_ADAPTER`, `HEALTH_SCORE_MODEL` (default `claude-opus-5-5`), `HEALTH_SCORE_EFFORT` (default `low`) and `HEALTH_SCORE_SINCE`. Config refuses `fake` in production. The `anthropic` adapter uses structured outputs, because a three-field schema is far below the grammar limit that the import schema hit (DEC-109 amended). Anthropic's server-side refusal fallback is on, as for imports. A refusal from every model means the recipe couldn't be scored, and nothing is written.
  - **`HEALTH_SCORE_SINCE`:** a date, changed with any change of scoring model or prompt. "Score them" treats scores from before it as due, shown as "from an older scorer". Cooks don't see those scores as out of date, because their recipes haven't changed. A reminder to change the date sits in the prompt file's header comment.
  - **Limits:** 30 `score` calls per user per hour, every call counted, bulk runs included. Over the limit, the call is refused with `TOO_MANY_REQUESTS` and a domain code. "Score them" stops and says how many are left. An automatic score that hits the limit leaves its recipe out of date. The monthly spend cap in Anthropic's console stays the backstop (DEC-104).
  - **Display:** labelled "AI health score", never an estimate, because a Health Score isn't an Estimate (`CONTEXT.md`). It uses one neutral colour, since traffic-light colours would read as the FSA scheme, as A–E letters would read as Nutri-Score (DEC-101). An out-of-date score is muted and says "out of date".
    - Recipe cards: a "7/10" chip, and nothing when the recipe isn't scored.
    - Recipe page: a section after "Nutrition per serving" with the score, the summary, the Suggestion, when it was scored and by which model, and Score or Rescore, which is off while offline.
    - Planner (FEAT-70): the chip on each dish in a slot card and on Recipe Bank cards, number only, muted when out of date. Not in the slot-editor picker, which is the shared combobox (cross-cutting #6).
  - **Ingredient edits (FEAT-68):** renaming a household ingredient or changing its unit puts the scores of every recipe using it out of date, along with those recipes' serving variations. A change of category, plant flag or shelf life doesn't. There's no automatic rescore: the recipes wait for Rescore or "Score them".
  - **Recipes page filter (FEAT-69):** a "Health score" filter in DEC-100's format, offering Any, 6+, 7+, 8+ or 9+. Unscored recipes are hidden while it's set, and out-of-date scores count. There's no sort control.
  - **The Suggestion and the non-goal:** this narrowly reverses the "ingredient substitution advice" exclusion. The reversal covers one Suggestion attached to a Health Score; there's no standalone substitution feature and no "what can I swap for X". Judged against DEC-110: the cook decides whether to make the change (rule 1), and it's labelled AI (rule 2).
  - **Data flow (cross-cutting #22):** each scored recipe's name, ingredient lines, step text and nutrition go to Anthropic. That includes recipes typed in by hand, which until now never left the app. Logs carry metadata only: recipe id, recipe kind, line count, adapter, model, tokens, latency and outcome. They never include recipe text, the summary or the Suggestion.
  - **Delivery:** FEAT-66 (scoring), FEAT-67 ("Score them"), FEAT-68 (ingredient edits), FEAT-69 (filter), FEAT-70 (planner). The day and plan score is DEC-113 (FEAT-71). The eval runner moves to FEAT-82 and gains a Health Score set. Scoring ships first, with a manual consistency check standing in until then.
- **Alternatives:**
  - (a) Score only when a cook presses a button: scores go out of date with every edit and stay that way.
  - (b) Score from the server after a save, in the background: untracked work that auto-stop can cut off.
  - (c) The Message Batches API for scoring existing recipes: half price, but asynchronous for up to 24 hours, which needs a table, polling and a scheduler.
  - (d) A formula over nutrition values: if the score were only traffic lights, DEC-110 rule 3 would require one. A formula can't judge a recipe with no nutrition, or veg, wholefood and processing.
  - (e) A score relative to the dish's role: a 7 would mean different things on different cards.
  - (f) Send the plant-points count: it would anchor the model on a number that counts a pinch of parsley like 200 g of spinach, and it would tie the score to `is_plant` edits. Sending each line's plant flag has the second problem.
  - (g) Sonnet 5.5 at half the price, or Haiku 4.5, which has no effort setting. Opus 5.5 at low effort keeps one model to know, and FEAT-82 can change it in config.
  - (h) A `rubric_version` column instead of `HEALTH_SCORE_SINCE`: a schema change for what a date does.
  - (i) Write a result whose recipe changed while it was being scored, marked out of date: an older call could overwrite a newer current score.
  - (j) A summary with no Suggestion: the household wants something to act on.
- **Why it won:** Badges are only worth having if most recipes carry a current one, so scores follow saves without anyone asking. The browser drives every call, so there's no background work to fit around auto-stop. The rubric gives the model fixed points, so scores are comparable across recipes, and the write guards keep an old score from passing as current.
- **Consequences (+):** Every recipe can carry a current score with no extra step. One mutation serves automatic scoring, Rescore and "Score them". Changing the model is a config change. No schema change beyond one nullable column.
- **Consequences (−):**
  - A save that changes what was scored costs a model call, very roughly 2p on Opus 5.5 at low effort.
  - Recipes typed by hand now leave the app.
  - Consistency is unmeasured until FEAT-82.
  - At 30 an hour, scoring 200 existing recipes takes about seven sittings.
  - A model or prompt change needs `HEALTH_SCORE_SINCE` changed by hand.
  - A Suggestion can be poor advice. It's labelled and never applied.
  - Rescore lets a cook re-roll a score they dislike.
- **Revisit when:** FEAT-82 shows the same recipe's score varying by more than a point between runs, or a cheaper model holding up. Also if cooks keep rescoring hoping for a different number, the cap gets in the way of ordinary editing, or Suggestions are routinely ignored or wrong.
- **Cross-refs:** CONTEXT.md (Health Score, Out of date, Suggestion), DEC-17, DEC-21, DEC-23, DEC-32, DEC-49, DEC-64, DEC-88, DEC-91, DEC-100, DEC-101 (amended), DEC-103 (amended), DEC-104, DEC-106, DEC-109 (amended), DEC-110 (amended); FEAT-57, FEAT-58, FEAT-66 to FEAT-70, FEAT-82; cross-cutting #6, #14, #16, #21, #22; non-goal: "AI / LLM features" (adjacency note amended).
- **Amended (2026-10-07) at FEAT-66 kick-off.** Full detail in FEAT-66's amended notes.
  - `healthScores.score` gains a `deleted` outcome for a soft-deleted recipe: no call, no write.
  - A score is current when it isn't stale and was scored on or after `HEALTH_SCORE_SINCE`, so a save or "Score them" updates an older scorer's score without a Rescore.
  - The limit counts only calls that get past the cheap checks (deleted, no lines, current).
  - A serving variation's request carries its base's `baseServings` beside its lines and steps, so the model can work out one base serving. "No ingredient lines" counts the base's lines too.
  - `recipes.get` returns the model that answered, as well as the Suggestion.
  - `HEALTH_SCORE_SINCE` is compared with the London day a score was made, and is required in production.
  - A fourth error, `HEALTH_SCORE_REQUEST_REJECTED`, covers a request the provider refuses outright, as for imports. The provider-error sorting and the refusal-fallback beta are now shared helpers in `backend/src/lib/model-features/` (cross-cutting #22).
  - An edit that commits between the write's re-read and its upsert could be stored as current. The gap is two statements wide, and closing it would need a row lock (DEC-36), so it's accepted.
- **Amended (2026-12-23).** The Health Score eval set moves from FEAT-82 to FEAT-86, which compares Opus 5.6 with Sonnet 5.6. "Score them" (FEAT-67) is best built after it, so existing recipes are scored once, by the chosen model.

### DEC-113 — Day and plan Health Scores: the eaten dishes' scores averaged by eaten servings, computed on read

- **Chosen:** The planner shows a Health Score for each day and for the whole plan, beside the plant-points badges (FEAT-41). It's the average of the eaten dishes' Health Scores, each weighted by its `eaten` servings (DEC-91).
  - **What counts:** every slot item with `eaten > 0` whose recipe has a score, out of date or not. A serving variation uses its own score, which already includes its base. A plan-meal leftover is an eaten item and counts (DEC-90). A prepared-only item, such as a cook-ahead base (`eaten = 0`), weighs nothing; it counts when it's eaten. Eat out, takeaway, other leftovers and empty slots have no eaten dishes and don't count.
  - **Gaps:** unscored dishes are left out, with a note such as "2 dishes not scored". If any score used is out of date, the average is muted. With no scored dish eaten, there's no value.
  - **Shown** to one decimal place and labelled AI (DEC-110 rule 2).
  - **Computed on read** by rule and never stored (DEC-32, DEC-110 rule 3).
  - **The non-goal:** "Nutrition tracking against goals" keeps its exclusions: no targets, no goals, no intake tracking and no nutrient totals. Its adjacency note is amended to allow this one average.
- **Alternatives:** (a) Keep the non-goal's line of no day or plan totals. (b) An unweighted mean of dishes: a side eaten once weighs as much as a main eaten by four. (c) A mean per meal, then a mean of meals: two averages for one idea. (d) A distribution instead of a number ("5 of 9 dishes scored 7 or more"). (e) Count takeaway nights at a fixed low score: a score no model made.
- **Why it won:** The household wants to see whether a week is healthy overall, the way plant points show its variety. Eaten servings are the only weight the plan already records, and computing on read keeps the average deterministic and free.
- **Consequences (+):** No new table and no model call. The average follows every slot edit and every new score.
- **Consequences (−):** Takeaway and eat-out nights don't count, so they can flatter a week. Weighting per-serving scores by servings treats a dessert serving like a main. An average of model judgements looks more precise than its inputs; the decimal place helps reading and doesn't add accuracy.
- **Revisit when:** The household starts reading the average as a target or asks for targets, which the non-goal still excludes. Also if the takeaway gap misleads.
- **Cross-refs:** CONTEXT.md (Health Score), DEC-32, DEC-88, DEC-89, DEC-90, DEC-91, DEC-101, DEC-110, DEC-112; FEAT-41, FEAT-71; non-goal: "Nutrition tracking against goals" (adjacency note amended).

### DEC-114 — Email one-time code replaces the magic link

- **Chosen:** Sign-in emails an 8-digit code that the user types into the app, through Better Auth's `emailOTP` plugin in place of its `magicLink` plugin. Codes last 10 minutes, allow 3 wrong tries, and are stored hashed in `verifications`; a resend replaces the earlier code. No link appears in the email. Still passwordless: DEC-41's no-passwords rule stands.
  - **The allow-list moves in front of Better Auth.** The plugin stores a code for any address and signs up whoever enters it, so wrapping the sender (enough for a 32-character link token) no longer protects anything. The Fastify auth route answers send and sign-in for a non-allow-listed email itself, with the same replies the plugin gives (a silent 200; `INVALID_OTP`), and a Better Auth `user.create.before` hook refuses any non-allow-listed user as a backstop. The replies don't hide membership: only listed addresses are rate-limited (a 6th send gets a 429) and reach the database and Resend (slower replies), so anyone can test whether an address is on the list, using up that person's sends as they do. Accepted at household scale; knowing an address is a member doesn't help guess its code. The gate logs only the domain of a refused address, never the request's raw text. Removing someone from the list now really locks them out once their sessions are deleted (DEC-93).
  - **Limits, per allow-listed email an hour:** 5 code sends (DEC-45, moved to the send route); 10 code entries per client (an IPv4 address or an IPv6 /64); 50 code entries in all. The entry limits were needed because the plugin's 3-tries count was read-then-write, so guesses sent at once all saw zero tries. Better Auth 1.7 checks one guess at a time, so they're now a second line of defence. Counting per client first means one attacker can't use up a person's entries; the overall 50 bounds guessing across many clients.
  - **Counted in Postgres** (`rate_limit_hits`, `plugins/sign-in-limits.ts`), one atomic upsert per limit, so every Fly machine (two run in `lhr` today, `docs/measurements.md`) shares the counts and a burst can't outrun them. The upsert commits on its own; expired rows are cleared in a separate statement that skips locked rows. This is a deliberate exception to cross-cutting #4 (multi-statement writes through `withTransaction`): the two statements don't need to succeed together, and sharing a transaction deadlocked under load. Account deletion clears the person's counters, since their keys hold the email (DEC-29). The general per-IP limits stay in memory; putting every request through the database isn't worth it for flood control.
  - **8 digits, not 6,** so the overall entry cap can sit at 50 without guessing becoming realistic. The env var names stay to avoid a `fly secrets` change.
  - **Client IP:** Fastify trusts `X-Forwarded-For` only from Fly's private proxy addresses, Fly's own public addresses (the app's shared IPv4 and `2a09:8280::/29`; added 2026-11-07 after every client resolved to the shared IPv4) and Cloudflare's published ranges (`plugins/trusted-proxies.ts`), not `trustProxy: true`. `*.fly.dev` is reachable around Cloudflare, so trusting every hop let a client choose its own IP. A value that isn't an IP address counts as one shared client. Better Auth's own limiter reads the resolved IP from a header we set, not the client's leftmost `X-Forwarded-For`. **Known gap:** anyone can send from Cloudflare's network (their own Worker fetching `*.fly.dev`) with a forged header, dodging the per-client limits; the 50-per-email entry cap doesn't depend on the IP and still holds. Follow-up: trust Cloudflare hops only when they carry a secret header set by a Cloudflare rule on the custom domain.
  - **One spelling per route:** the auth route only forwards paths made of plain segments (letters, digits, `-`, `_`) and 404s anything else. Forwarding goes through `new URL`, which tidies `./`, `\` and `%2e`; without this, a tidied-up spelling reached Better Auth after the allow-list gate and the limits had matched the untidied path and let it through.
  - **Smaller surface:** the plugin also mounts password-reset, email-change and verification routes. The Fastify auth route 404s all of them, and Better Auth's `disabledPaths` blocks them again on its own normalised path; only send and sign-in reach Better Auth, and send is refused unless `type` is `sign-in`.
  - **Re-sign-in before account deletion (DEC-93)** uses the same code form on Settings; the code mints a fresh session, which is what the 24-hour check reads.
  - **e2e** can't read a hashed code back, so `SIGN_IN_CODE_FIXED` makes every code a known value and skips the email. Config refuses it in production. The e2e email is on the allow-list like any real user.
- **Alternatives:** (a) Keep the link and add a code alongside it. (b) Keep the link and have the installed app poll for a session approved in the browser. (c) Web app manifest link capturing. For the lockout: (d) bind each code to the browser that requested it, with a cookie, so other clients can neither use up its tries nor replace it.
- **Why it won:** A link opens the default browser, not the installed PWA. On iOS a home-screen app has its own cookie storage, separate from Safari, so the session landed in Safari and the PWA stayed signed out. A code is entered where the user started, so the cookie lands there on every platform. (a) keeps the broken path as the obvious one to tap. (b) is bespoke auth code with more to secure. (c) is Android-only and unreliable from mail apps. (d) is the only complete fix for lockout, but the plugin keys codes by email and only the latest one works, so it means writing our own send and verify endpoints; held back until lockout is a real problem.
- **Consequences (+):** Sign-in works in the installed PWA on iOS and Android. The deletion sweep matches one `identifier` instead of parsing JSON. The `/auth/verify` page and the redirect-URL rules for Better Auth go away.
- **Consequences (−):** Signing in on one device from an email read on another means reading the code across, rather than tapping a link there. An 8-digit code is still guessable in a way a long token isn't: only allow-listed addresses can be attacked, at most 50 guesses an hour each against 100 million codes, about 0.4% over a year of non-stop guessing. Lockout is harder but not impossible: blocking someone's code entry for an hour takes five or more clients, which an attacker holding an IPv6 /48 has. Anyone can also request codes for an address, which replaces the pending code and can use up its 5 sends an hour. Unlocking a household member is a one-line `DELETE` (OPERATIONS.md). Phishing shifts from a fake link to a page asking for the code.
- **Revisit when:** Guessing shows up in logs (429s on the code-entry route), Cloudflare's IP ranges change, or the household finds typing codes a burden; passkeys would be the next step, not a return to links. If guessing does appear, lower the entry limits or lengthen the window. If someone is locked out more than once, do (d).
- **Cross-refs:** DEC-29, DEC-41 (superseded in part), DEC-42, DEC-43, DEC-45, DEC-58, DEC-93; FEAT-14, FEAT-15, FEAT-35; cross-cutting #17; non-goal: "Password authentication".

### DEC-115 — Planner shows one card per day below `md`; the grid stays at `md` and up

- **Chosen:** Below `md` (768 px) the planner renders a vertical list of day cards: a header with the day and its plant-points badge, then one row per occasion holding the existing slot card. From `md` up it renders the days-by-occasions grid. The layout is chosen by a media-query hook (`useIsMediumViewport`), so only one layout is ever mounted. This adds a second breakpoint to the planner; the Recipe Bank and bank → slot drag keep their `lg` gate (DEC-84, DEC-85).
- **Alternatives:** (a) Keep the grid and tighten it: a slimmer date column and wrapping names. Cheapest, and it fits with two occasions, but names still wrap into narrow cells and a third occasion brings sideways scrolling back. (b) One day at a time with a day strip and swipe. Most room per meal, but slot ↔ slot drag across days goes. (c) Both layouts in the DOM, switched with Tailwind `hidden`. Simpler, but every slot's dnd-kit ids register twice.
- **Why it won:** The main phone use is one-handed in the kitchen (DEC-53). Full-width rows give dish names, diners and comments room, scale to any number of occasions, keep the whole week scrollable, and keep slot ↔ slot drag.
- **Consequences (+):** No sideways scrolling and no cut-off names on phones. The slot card is unchanged. Room in the day header for FEAT-71's day badge.
- **Consequences (−):** A week takes more vertical scrolling than the grid, and you can't scan one occasion down the week at a glance. Two layouts to keep in step. Three widths now matter to the planner (`md`, `lg`, and below `md`).
- **Revisit when:** The household misses comparing one occasion across the week on a phone, or long plans make the list tiring to scroll.
- **Cross-refs:** FEAT-72, FEAT-31, FEAT-40, FEAT-41, FEAT-70, FEAT-71; DEC-53, DEC-84, DEC-85.

### DEC-116 — Cook mode: one method step per screen, a gather screen first, the screen kept awake, and nothing stored

- **Chosen:** A cook mode for one recipe, at `/recipes/$recipeId/cook`, opened from a "Start cooking" button on the recipe page and from a dish being cooked on the planner and home page.
  - **Gather screen.** It comes first as step 0. It shows the recipe's ingredient list, scaled like the recipe page, with a tick box on each line. Ticks are only for the cook's reference and never block moving on.
  - **One method step per screen.** Each step after that is shown in large type, as on the recipe page: the step's prep-ahead badge (DEC-96), its text with the DEC-95 highlighting, its ingredient chips scaled by the portions (DEC-99), and its safety note and tip (DEC-94).
  - **Moving between screens.** Large Back and Next buttons sit fixed at the bottom, in thumb reach. A "Next: …" line previews the following step. Tapping "Step N of M" opens a list of the steps to jump to. There's no swipe in the first cut.
  - **Prep-ahead steps** appear in their usual place with their badge. Cook mode has no Plan ahead block.
  - **The URL** holds the portions as `?servings=`, with the same schema and fallbacks as the recipe page (DEC-98), and the current screen as `?step=` (0 is the gather screen). Moving between steps replaces the history entry, as the stepper does, so Back leaves cook mode, and Forward returns to the same step.
  - **The screen is kept on** with the Screen Wake Lock API while cook mode is open. It takes the lock again when the page becomes visible, and lets it go on leaving.
  - **Nothing else is stored.** Ticks live in React state and are lost on reload. No table, no procedure, no browser storage.
  - **The cook's own recipe only.** A serving variation walks through its own method, as its recipe page shows it, not its base's.
- **Alternatives:** (a) Keep the non-goal and rely on the recipe page. (b) A scrolling list with the current step enlarged: it keeps look-ahead, but it's close to the recipe page with a highlight added, still needs scrolling with messy hands, and lets the current step drift off screen. (c) Step timers started from the times DEC-95 already finds, either in-page or alerting in the background. (d) Progress kept in browser storage, or on the server and shared between the two cooks. (e) Hands-free advance by voice or gesture.
- **Why it won:** The trigger the non-goal named, real cooking with the app, has happened. Cooking from the recipe page, the screen locks partway through, the cook loses their place in the method, and the text is hard to read at arm's length. One large step per screen with the screen kept on answers all three. The preview line and step list bring back the look-ahead that option (b) would have kept. Everything cook mode shows already comes from `recipes.get`, so it adds no schema, no procedure and no new dependency.
- **Consequences (+):** Frontend only. It reuses the scaling, chip, highlighting and note components rather than copying them. The URL keeps the step through a reload or an accidental Back and Forward.
- **Consequences (−):** Ticks are lost on reload, and the two cooks don't share progress. Wake Lock support differs by browser, and on unsupported browsers the screen still locks. Times in step text aren't timers, so a cook still needs a kitchen timer. A long step with notes may still need scrolling on a small phone.
- **Revisit when:** The cooks reach for timers often enough that a separate timer gets in the way, which is the trigger for in-page timers first. Also if losing ticks on reload annoys in practice, or if the two cooks cook one recipe together and want shared progress.
- **Amended (2026-10-24).** Cook mode now has a horizontal swipe: swipe left for Next, right for Back. Touches that start within 24 px of either screen edge are ignored, so the iOS and Android edge-swipe Back still works. A gesture needs 50 px of travel and must be at least twice as wide as it is tall, so scrolling a long step or the gather list isn't read as a swipe. Swiping never leaves cook mode: it does nothing past the gather screen or the last step, and Finish and Exit stay buttons. There's no vertical swipe, because vertical movement is already how a long step or the gather list scrolls, and a pull down at the top of the page means refresh in mobile Chrome. Back on the gather screen now closes cook mode, as Exit does, instead of being disabled, and so does the Left arrow key there. A right swipe on the gather screen still does nothing, so a stray swipe can't lose the ticks.
- **Cross-refs:** CONTEXT.md (Cook mode), DEC-23, DEC-36, DEC-49, DEC-94, DEC-95, DEC-96, DEC-98, DEC-99; FEAT-31 (slot card), FEAT-55, FEAT-73; non-goal: "Cook-mode timers, hands-free advance and shared progress" (renamed from "Cook-mode / step-by-step / timer integration" and narrowed: the step view and wake lock are built; timers, hands-free advance and stored progress stay out).

### DEC-117 — AI meal planning: a wizard creates a plan from a Plan Proposal, which the cook reviews slot by slot, through a `MealPlanner` seam

- **Chosen:** A planning wizard creates a new plan. A model proposes meals for it, and nothing exists until the cook applies what they kept in Plan Review. **Plan Proposal**, **Plan Review**, **Brief** and **Fixed meal** are defined in `CONTEXT.md`.
  - **What it's for:** five problems, all named by the household:
    - a blank-page week
    - the same recipes coming round
    - balancing plant variety and Health Scores
    - making batch cooking flow across the week
    - varying taste profiles
  - **The wizard:**
    1. **Dates.** The same rules as any new plan: at most 14 days (`PLAN_MAX_RANGE_DAYS`) and no overlap with an active or future plan (DEC-38).
    2. **Who's eating.** Each slot's attendance, as the slot editor records it: named household members plus a guest count. It's set once for every slot, then changed per slot. The headcount is diners plus guests, as on the planner.
    3. **Fixed meals.** For any slot, one of:
       - a specific recipe
       - eat out
       - takeaway
       - a batch to cook for later (a recipe and a number of portions)

       The model plans around Fixed meals and never changes them. Leftovers can't be fixed: the model proposes them.
    4. **Brief.** Optional plain text (DEC-49). It may steer by mood, effort, cuisine or health, and may name ingredients to use up.

    Then the model makes a Plan Proposal and Plan Review opens.
  - **What the model may propose,** for each slot that isn't fixed:
    - A recipe slot with **one main dish** from the household's pickable recipes (cross-cutting #5), eaten by the slot's headcount. Sides and desserts stay manual.
    - Extra portions of a dish to eat later (`prepared > eaten`, DEC-91), and `plan_meal` leftovers slots that eat them (DEC-90).
    - Nothing at a slot where nobody eats (headcount 0): the wizard fixes it to eat out. (Amended 2026-11-30, 2026-12-13.)
    - **Never** eat out, takeaway, or `takeaway` / `other` leftovers. **Never** a recipe outside the library: it never invents one, because Recipe Generation stays deferred.
    - A batch, fixed or proposed, is planned to be used up within the plan. Portions left over for the freezer wait for the storage feature, which will record which recipes freeze well. The model doesn't guess.
  - **What the model is told:**
    - **Each pickable recipe:**
      - id, name and tags (DEC-97)
      - kind (standalone, base or serving variation, with its base) and `baseServings`
      - active and total time
      - average rating
      - Health Score, and whether it's out of date
      - ingredient names, without quantities, so it can judge taste and plant variety
      - the date it was last planned, and how many times it was planned in the 4 weeks before the plan starts, both worked out by rule from non-deleted plans
    - **The plan:** its dates and occasions, each slot's headcount, the Fixed meals and the Brief.
    - **On "Another go":** the previous proposal and the cook's added note.
    - **Not sent:** method text, comments, cost, images, nutrition, the plant-points count (DEC-112 alternative (f)), and who the diners are (headcounts only).
  - **What comes back:**
    - For each unfixed slot, its dishes and a reason of up to 120 characters.
    - A summary of the week of up to 300 characters. The summary also says how the model read the Brief ("I took 'light' to mean under 30 minutes and no cream"), so a misreading shows and "Another go" can correct it.
  - **Plan Review:**
    - The proposed week, laid out like the planner. Each proposed slot is badged as an AI suggestion, with its reason.
    - For each slot the cook can:
      - keep it
      - swap it for a recipe they pick in the shared combobox (cross-cutting #6)
      - suggest again for that slot alone
      - discard it, leaving the slot empty
    - **Another go** reruns the whole week with an added note.
    - Review shows the planner's shortfall and "left in plan" warnings (DEC-88, DEC-91), plant points (FEAT-41) and the day and plan Health Score (DEC-113). The app works them out by rule over the proposal as it stands, and they update as the cook edits (DEC-110 rule 3).
    - **Apply** creates the plan in one `withTransaction`: every slot's attendance, the Fixed meals, and the proposals that were kept. Then it opens the plan in the planner.
  - **Nothing is stored before Apply.**
    - The proposal lives in React state (DEC-09) and is lost on reload, at the cost of one rerun. There's no draft table.
    - Abandoning the wizard leaves no plan behind.
    - Reasons and summaries are never stored.
  - **Labelling (DEC-110 rule 2):** proposed meals are badged in review. Once applied they carry no label: a planned meal is the cook's choice, not a claim a reader could take for fact. So there's no schema change.
  - **Seam:** `MealPlanner`, with `propose(request, signal)` for a whole plan and `proposeSlot(request, signal)` for one slot, following DEC-109's pattern.
    - **Adapters:** `anthropic` and `fake`.
    - **Config:** `MEAL_PLAN_ADAPTER`, `MEAL_PLAN_MODEL` (default `claude-opus-5-5`) and `MEAL_PLAN_EFFORT`. The default effort is set at FEAT-74 kick-off, and FEAT-82 tunes it. Config refuses `fake` in production.
    - **Provider settings:** structured outputs, and Anthropic's refusal fallback on, as for scoring.
    - **Normaliser, after the seam, on every adapter's output:**
      - Every recipe id is pickable and in the household.
      - Fixed slots are never changed.
      - Every recipe slot has exactly one eaten dish, eaten by its headcount.
      - Every item follows DEC-91's rules.
      - Every `plan_meal` leftover eats a dish prepared earlier in the plan.
      - No eat out or takeaway.
      - Reasons and summary are plain text within their lengths.
      - A slot that fails is dropped to empty and counted, and review says so. A shortfall is never a failure: it shows as the usual warning.
  - **Calls:** one synchronous tRPC mutation per proposal and per single-slot suggestion, on `httpBatchLink` (cross-cutting #16), as for imports (DEC-104). Neither writes anything. The time limit is set at FEAT-74 kick-off, from a real call against the household's library for a 14-day plan. If a 14-day proposal can't finish within one request, cross-cutting #22's background-work trigger fires, and this DEC is amended before building goes on.
  - **Limits:**
    - 5 whole-plan proposals per user per hour, counting the first and every "Another go".
    - 30 single-slot suggestions per user per hour, counted separately.
    - Only calls that reach the model count.
    - Over a limit, the call is refused with `TOO_MANY_REQUESTS` and a domain code.
    - The wizard's model calls are off while offline.
    - The monthly spend cap in Anthropic's console stays the backstop.
  - **Data flow (cross-cutting #22):**
    - **New to Anthropic:** average ratings, how recently and how often each recipe was planned, headcounts, Fixed meals and the Brief.
    - **Already sent by other features:** recipe names, ingredient names and Health Scores.
    - **Logs carry metadata only:** `reqId`, feature `meal_plan`, adapter, model, tokens, latency, outcome, the number of slots, Fixed meals and library recipes, the Brief's length, and how many slots were dropped. They never carry the Brief, the note, reasons, the summary or recipe names.
  - **The non-goals:**
    - This narrowly reverses "meal-plan suggestions": Plan Proposals made in the wizard only.
    - A Brief naming ingredients to use up narrowly reverses "what can I cook with X", within planning only.
    - **Still excluded:**
      - recipe recommendations (a standalone "you might like" feed)
      - "what can I cook with X" outside planning
      - a model inventing recipes
    - **Deferred to a later version** (non-goal "AI meal planning follow-ons"):
      - planning with AI on an existing plan
      - clarifying questions when a Brief is unclear
      - freezer surplus
  - **Delivery:**
    - FEAT-74: the seam and whole-plan proposals, dishes only
    - FEAT-75: the wizard, Plan Review and Apply
    - FEAT-76: batch cooking in proposals
    - FEAT-77: suggest again for one slot
    - FEAT-82 gains a Plan Proposal eval set.
- **Alternatives:**
  - (a) Keep the exclusion.
  - (b) A rule-based helper with no model ("not planned in 4 weeks, rated 4+, scored 7+"). It covers the rut and some of the balance, but it can't read a Brief, judge taste variety or sequence batch cooking.
  - (c) Suggestions in the slot editor only. Smallest, but blind to the week's balance and batch flow.
  - (d) "Plan with AI" on an existing plan. It could rerun on a half-filled week, but slots already filled and Fixed meals would blur. The household chose a wizard that creates the plan, and this is deferred.
  - (e) Fill the plan and let the cook undo. This breaks rule 1.
  - (f) Store the proposal as a draft. It would survive a reload, but costs a table, and losing a proposal only costs one rerun.
  - (g) Clarifying questions when the Brief is unclear. They add a step and a model call before any plan appears. The summary's reading of the Brief, plus "Another go", covers it for now.
  - (h) Let the model judge which recipes freeze well. That's a guess presented as fact, so freezer surplus waits for the storage feature.
  - (i) Propose sides and desserts. More to review, and it depends on side recipes existing.
  - (j) Label applied meals as AI. A planned meal isn't a claim of fact, and the label would need a column.
- **Why it won:** A model earns its place here only for what rules can't do: reading a Brief, judging taste variety, and sequencing batch cooking across a fortnight. A wizard that creates the plan keeps the cook's inputs (who's eating, what's fixed) explicit. Plan Review keeps every meal the cook's decision. The app's own rules show the numbers, so a proposal can't misreport plant points, Health Scores or balances.
- **Consequences (+):**
  - No schema change.
  - It reuses attendance, slot items and their rules, the consumption balance, plant points, the combobox, `pickable-recipes`, `withTransaction` and the model-feature helpers.
  - Changing the model is a config change.
- **Consequences (−):**
  - A 14-day proposal is the largest model call in the app, and may not fit in one request (the named trigger).
  - Ratings and plan history now leave the app.
  - A proposal is lost on reload.
  - Review needs plant points and the day and plan Health Score for slots that aren't saved yet. Today both are computed only over saved slots. The rule code has to be shared rather than copied, which is a stop-and-ask on those helpers at kick-off.
  - Review's day and plan Health Score needs FEAT-71 first.
  - A reason can be wrong or flattering. It's labelled and never kept.
  - Proposals can only be as varied as the library and its tags.
- **Revisit when:**
  - Cooks discard most of a proposal most of the time, so it isn't earning its cost.
  - "Another go" keeps hitting the limit.
  - Proposals run out of time.
  - The storage feature lands (freezer surplus).
  - Briefs are often misread (clarifying questions).
  - The cooks want to plan with AI on an existing plan.
- **Refined (2026-10-25), settled with the user before the kick-offs.** These narrow the decision above without reversing it:
  - **Review:**
    - Every suggestion counts as kept unless the cook swaps or discards it, so there's no keep action.
    - A swapped or discarded slot can have its suggestion restored.
    - Suggest again works on any slot that isn't fixed and has someone eating, including swapped and discarded ones.
    - Review offers nothing else. Changing a slot's type or attendance, or adding sides, happens in the planner after Apply.
  - **"Another go":** swapped slots are sent as Fixed recipes and discarded slots as fixed empty slots, so both survive. Only slots still as suggested are proposed again.
  - **Going back a step** keeps the proposal. Continuing after a changed input asks first, then needs a new proposal.
  - **Who's eating:** it starts as every household member and 0 guests at every slot. It can be changed for all slots, then by occasion, then by slot.
  - **A Batch Fixed meal** (CONTEXT.md):
    - `portions` is the total cooked.
    - It's fixed only where people eat, and they eat it there.
    - Fewer portions than the slot's headcount is refused.
    - For a fixed serving variation, the model is asked to cook a Batch of its base earlier in the plan. A shortfall otherwise shows as the usual warning.
  - **Apply logs metadata only:** counts from the review (slots suggested, swapped, discarded and suggested again, and how many times "Another go" was used), sent by the client, logged under feature `meal_plan` and never stored. This lets the first revisit trigger be seen.
  - **Release order:**
    - FEAT-71 is built first.
    - FEAT-75 ships `/plans/propose` with no link to it.
    - FEAT-76 adds the plans page's "Plan with AI" entry, so the wizard doesn't go live before batch cooking.
  - **FEAT-74's readings:**
    - The Brief is capped at 500 characters and the note at 200.
    - Recency counts the 28 days before `startDate`.
    - Effort defaults to `medium`.
    - The time limit aims for a 75-second hard timeout, under Cloudflare's 100-second origin limit (DEC-72).
  - **FEAT-75's three stop-and-asks** (`createWithSlots`, the step 1 date check, figures over unsaved slots) are approved in principle. Kick-off confirms names and the split of shared rule code.
- **Cross-refs:** CONTEXT.md (Plan Proposal, Plan Review, Brief, Fixed meal, Batch), DEC-09, DEC-17, DEC-21, DEC-32, DEC-33, DEC-38, DEC-49, DEC-64, DEC-72, DEC-88, DEC-89, DEC-90, DEC-91, DEC-97, DEC-104, DEC-109, DEC-110 (amended), DEC-112, DEC-113; FEAT-19, FEAT-21, FEAT-27, FEAT-31, FEAT-41, FEAT-71, FEAT-82 (amended), FEAT-74 to FEAT-77; cross-cutting #5, #6, #16, #22; non-goals: "AI / LLM features" (adjacency note amended), "AI meal planning follow-ons" (new).
- **Amended (2026-11-15) by DEC-118.** Plan Proposals receive the household's available Stock items and may propose Leftovers from Storage and Variations on a held base (FEAT-81). Freezer surplus, planning food into the freezer, stays deferred: nothing yet records which recipes freeze well.
- **Amended (2026-11-30).** The wizard never cooks at a slot where nobody eats (headcount 0). A recipe or Batch can't be fixed there, the model may not propose a prepared-only Batch there, and Suggest again isn't offered there: such a slot stays empty. The household never batch-cooks at a meal nobody eats. The planner's own prepared-only items (DEC-91) are unchanged.
- **Amended (2026-12-13).** A slot where nobody eats defaults to the Fixed meal eat out, and "Plan it for me" isn't offered there. The cook may change it to takeaway. The default is worked out from attendance rather than stored, so a slot that gains diners goes back to being planned. Applying the plan records the slot as eat out, not empty.
- **Amended (2026-12-20) by DEC-119.** Apply's review counts are now stored, as a row in `model_usage`. Reasons, summaries and the proposal itself are still never stored.

### DEC-118 — Storage: Stock items in three locations, Reservations that settle on read, and Staples tracked by state

- **Chosen:** The household records what it holds in three Storage locations (Freezer, Fridge, Pantry) as Stock items. Plans and shopping lists reserve stock, and a Reservation leaves storage once its day has passed. Staples are a separate, uncounted state on an ingredient. **Storage location**, **Stock item**, **Use-by**, **Reservation**, **Staple** and **Leftovers** are defined in `CONTEXT.md`.
  - **What it's for:** not buying food that's already held, and eating Fridge food before its Use-by. Freezer turnover is not a goal. The app shows how old frozen food is, but nothing pushes old frozen or Pantry food to be eaten first, because frozen and Pantry food keeps a long time.
  - **A Stock item** is an amount of one ingredient, in that ingredient's one unit (DEC-18), or portions of one recipe, with the date it went in. It's always an existing ingredient or recipe, never free text, so the shopping list always has something to net against.
    - The backend never merges items. The Storage screen combines Freezer and Pantry items per ingredient or recipe and lists Fridge items one by one.
    - A Fridge item has a Use-by, editable. It defaults to the date added plus the ingredient's average shelf life, or plus 3 days for cooked portions. Moving an item into the Fridge sets a fresh default.
    - An item at zero is deleted.
    - A soft-deleted recipe's Stock item stays and can still be eaten (DEC-21).
  - **Storing from the plan** (FEAT-79) is two counts on a slot item: `frozen` (into the Freezer) and `chilled` (kept in the Fridge, added at FEAT-79's kick-off). Leftovers are `prepared − eaten − frozen − chilled`. Raising a count creates a Stock item in that location in the same transaction. It can happen at plan time or on any later day. After that the Stock item stands on its own: editing it never changes the plan. Lowering a count takes back only linked portions still held and unreserved. Slot item ids stay stable across slot edits and moves, so the link survives.
  - **A Reservation** is an amount of one Stock item set aside by a slot (Leftovers from Storage, or a frozen base for a Variation) or by a plan's shopping line ("use from storage"), with the date it's needed.
    - Available stock is quantity minus Reservations, across all plans.
    - Changing or clearing the slot or line releases it, and deleting a plan releases its unsettled Reservations, with a warning first.
    - A shopping line draws from the Fridge first, by soonest Use-by, then the oldest Freezer and Pantry items. The cook can change this.
    - Ticking a shopping line never moves stock, and bought food is never added to storage.
    - **Amended (2026-12-10), FEAT-84:** bought food can be added to storage, but only by confirming it in a **Storage Review**. A cook marks ticked lines to be reviewed, and once the food is home enters what was really bought and where it went. Ticking and marking still move no stock. Confirming adds a Stock item and reserves what the plan needs from it, so the food leaves storage when it's cooked. A ticked Staple line can't be marked, because its tick has already restocked it. A cook can make an ingredient a Staple during the review. The list also remembers the Reservations a line has settled, so food already used doesn't go back to "to buy".
      - **Alternatives:** (n) Add the stock without reserving what the plan needs. Cooking takes out only what's reserved, so bought food would stay in storage after it was eaten. (o) Restock Staples in the review instead of on the tick. A Staple nobody reviewed would stay on every list. (p) Pre-fill the amount the plan needs. What's bought is a pack, not the recipe's amount. (q) Confirm everything at once at the end. Closing the page halfway would lose the entries.
  - **Settling on read:** once a Reservation's day has passed (Europe/London, DEC-33), the next read of storage, the shopping list or the planner deletes it and lowers its Stock item, in one statement inside `withTransaction` (cross-cutting #23).
  - **Leftovers from Storage:** eating stored food is a `leftovers` slot with a new `leftovers_source` value, `storage` (DEC-25). The food is a Stock item while held and Leftovers once a slot eats it.
  - **A frozen base for a Variation:** the cook chooses "Use frozen base" on the slot, and the reserved portions join the base pool in the consumption balance (DEC-88). Only the Variation's own ingredients go on the list.
  - **Staples:** a nullable state on an ingredient (in stock, running low, out), with the one Storage location it's kept in (added at FEAT-80's kick-off). The state and the location are set together or both empty. Each location's tab on the Storage screen lists its own Staples. A Staple is never a Stock item, in any location. Running-low and out Staples appear on every current list. In-stock Staples the plan needs fold into a collapsed group. Ticking a Staple line restocks it, and unticking restores the previous state. This is the one exception to ticks having no side effects, because a Staple's state is a single flag that's easy to reverse.
    - **Amended (2026-12-10), FEAT-83:** Staples no longer sit in groups of their own. A Staple the plan needs is a line in its category with the amount needed, and a running-low or out Staple it doesn't need is a line in its category with no amount. Each carries a chip with its location and state, and the app never compares the amount with the state: the cook judges whether "in stock" covers 400 g. The tick rule is unchanged, and while a restocking tick stands the chip shows the change ("running low → in stock"). A Staple matches a line only by ingredient, never by a similar name; two ingredients for one food are merged, not matched.
      - **Alternatives:** (k) Show an in-stock Staple as "From storage" with a "buy anyway" switch, as a reserved line does. It needs a new per-plan record, and with no amount it still can't say whether the Staple covers the need. (l) Keep a "Staples to restock" group for Staples the plan doesn't need. It leaves two places to look. (m) Match Staples to lines by similar names. "Eggs" would match "Egg noodles".
    - **Amended (2026-12-23):** anything that leaves a Staple running low or out unticks it on every plan's list and forgets the state its tick replaced, because a tick made before it ran out no longer means bought. That covers setting its state, confirming it in a Storage Review (that plan's own tick stays, as the item was just bought) and unticking the line that had restocked it. In the first two cases, ticks on it that this device hasn't sent yet are dropped too. Another device's unsent tick still wins when it arrives (DEC-36).
  - **No periodic "check your freezer" prompt.** Fast editing keeps the record honest, plus a "Check your Staples and storage" banner on each plan's list, shown until dismissed.
  - **Plan Proposals** (DEC-117) receive the available Stock items, leaving out past-Use-by Fridge items. They're told to use Fridge food by soonest Use-by. They may propose Leftovers from Storage and Variations on a held base. They never net ingredients, and never plan food into the freezer.
    - **Data flow (cross-cutting #22):** new to Anthropic: the names, kinds, locations, amounts and Use-by dates of held stock. Logs gain only the count.
  - **What's dropped from the source spec:** the recipe-card badge, the "uses what I've got" filter, the oldest-first sort, the periodic freezer check, and decrementing stock on a shopping tick.
  - **Schema, approved in principle** (kick-offs confirm names and constraints):
    - FEAT-78: `stock_items`, `stock_reservations`, and the `storage_location` enum
    - FEAT-79: `meal_plan_slot_items.frozen` and `meal_plan_slot_items.chilled`
    - FEAT-80: `ingredients.staple_state` and `ingredients.staple_location`, `meal_plans.storage_glance_dismissed_at`, and the Staple state a tick replaced
    - FEAT-81: `leftovers_source` value `storage`, and `meal_plan_slot_items.from_storage` (added at FEAT-81's kick-off: the plan's record of portions taken from storage, which outlives settled Reservations), and an index on `stock_reservations.slot_item_id`
  - **Navigation:** Storage takes Ingredients' place in the phone tab bar. Ingredients is linked from Storage and Settings.
  - **Delivery:**
    - FEAT-78: Stock items, the Storage screen, settling
    - FEAT-79: freezing and keeping in the fridge from the plan
    - FEAT-80: shopping against storage, and Staples
    - FEAT-81: Leftovers from Storage, frozen bases, and Plan Proposals
    - The eval runner moves to FEAT-82 and gains a storage input.
- **Alternatives:**
  - (a) Keep the "Pantry / inventory tracking" exclusion.
  - (b) Freezer only, with the model generic enough to add the others later (the source spec). The household wanted Fridge Use-by and the Pantry in the same cut, and as labels on one model they cost little more.
  - (c) Free count units on stock ("5 fillets"), flagged but never netted (the source spec). DEC-18 already gives every ingredient one unit, so there's nothing to convert, and netting gives a real figure.
  - (d) Work out what's held from Reservations on every read, with nothing settled. There'd be no writes on read, but deleting a past plan would bring its eaten food back.
  - (e) Decrement stock when a shopping line is ticked (the source spec). Ticks can be undone and are reset by DEC-31, and a line used from storage is never ticked.
  - (f) Confirm each meal as eaten. It's accurate, but it costs a tap per meal, and nothing else in the app needs it.
  - (g) A scheduled job to settle Reservations. There's no scheduler, and auto-stop (DEC-64) means no process would be running to do it.
  - (h) A two-way link between a frozen Stock item and its slot item. It keeps the plan's history exact, but every Storage edit would then have to update a plan.
  - (i) Staples as Pantry Stock items with amounts. That's the upkeep the original non-goal warned about, for food that's simply in the cupboard or not.
  - (j) Prefer the oldest frozen food first, in planning and on the list. Frozen food keeps a long time, so the household chose not to.
- **Why it won:** The only upkeep that pays for itself is stock that saves a purchase or catches Fridge food before it goes off. Holding stock in each ingredient's one unit keeps netting a subtraction. Reservations give meals and shopping lines one rule. Settling on read fits an app with no scheduler, and storing amounts keeps settled food settled.
- **Consequences (+):**
  - No unit conversion, and the aggregation stays a pure sum (DEC-18).
  - It reuses the consumption balance, the leftovers picker, the slot-type enum, `withTransaction`, `dateUtils`, the searchable combobox and the Plan Proposal seam.
  - Most reads settle nothing, so the cost is one indexed check.
- **Consequences (−):**
  - The record changes on what was planned, not on what happened, so it drifts. Fast editing is the only correction.
  - Reads now write. A read that forgets to settle shows eaten food (cross-cutting #23).
  - A plan's `frozen` count and the Stock items it made can disagree after edits. The plan keeps the count as a record.
  - Four schema changes across four features.
  - The Ingredients tab moves off the phone tab bar.
  - Held stock now leaves the app in Plan Proposals.
- **Revisit when:**
  - Cooks stop correcting the record and it's routinely wrong (reconsider a periodic check, or confirming meals).
  - A background job runner arrives (move settling to it).
  - The household wants freezer turnover after all (oldest-first).
  - Fridge food is often eaten past its Use-by (per-recipe shelf life for cooked food).
- **Cross-refs:** CONTEXT.md (Storage location, Stock item, Use-by, Reservation, Staple, Leftovers, Variation), DEC-16, DEC-17, DEC-18, DEC-21, DEC-25, DEC-31, DEC-33, DEC-36, DEC-37, DEC-49, DEC-64, DEC-88, DEC-90, DEC-91, DEC-110, DEC-117 (its "storage feature" trigger met for the data only; freezer surplus stays deferred); FEAT-68, FEAT-76, FEAT-78 to FEAT-81, FEAT-82 (amended), FEAT-83, FEAT-84; cross-cutting #4, #5, #6, #8, #22, #23 (new); non-goals: "Pantry / inventory tracking" (reversed), "Cooked-base shelf-life tracking" (narrowed), "AI meal planning follow-ons" (freezer surplus still excluded).

### DEC-119 — Model usage is kept in a `model_usage` table: a row for each model call, and for each import saved, import discarded and Plan Proposal applied

- **Chosen:**
  - **One table** in the app's own database. Each row is a model call or something a cook did with its result. Common facts are columns (feature, outcome, model, tokens, estimated cost, time taken), and what differs by feature is `jsonb`.
  - **Written by the helper that writes the log line,** so the two can't drift. The logs stay as they are, for incidents (DEC-75).
  - **Best effort.** A row that can't be saved never fails the cook's action. The failure goes to Sentry.
  - **Cost is an estimate in US dollars,** worked out when the row is saved, from a price table kept by hand in the code. Anthropic bills in dollars, so the figure can be checked against its console with no exchange rate.
  - **Corrections in Import Review are worked out by the server** when the recipe is created, by comparing the proposal with what the cook saved. "Create recipe" sends each row's key so they can be matched.
  - **Metadata only, as for the logs:** names of fields, counts and ids. Never a value, recipe text or who the cook was.
  - **Kept for good.** A household makes a few dozen rows a month, so nothing needs clearing out.
  - **Read with SQL** kept in `OPERATIONS.md`. There's no screen.
- **Alternatives:**
  - (a) Pay Axiom for longer retention. It keeps the logs, but at a monthly price for a few dozen rows, and it doesn't record anything new.
  - (b) A product analytics service such as PostHog. It brings charts, but also a new vendor, a new dependency and household data leaving the app, for two cooks.
  - (c) The browser counts the corrections, as Plan Review does (DEC-117). It needs no keys, but the counts couldn't be tested against the recipe that was saved.
  - (d) Two tables, one for calls and one for events. Each would have fewer empty columns, but every question about an import needs both.
  - (e) Work the cost out when reading. An old month's cost would change with the price table, and SQL can't see prices that live in the code.
- **Why it won:** The data is small and belongs with the recipes and plans it describes. The database is already backed up, and it needs no new vendor.
- **Consequences (+):** Months can be compared. A change of model, effort or prompt can be judged by what cooks correct, as well as by FEAT-82's evals. DEC-117's first revisit trigger ("cooks discard most of a proposal") can be checked over more than 30 days.
- **Consequences (−):**
  - Every model feature now writes one more row per call.
  - The price table is updated by hand. A model missing from it has no cost until someone adds it.
  - The estimate reads low when a call is cut off, or when one model declines and another answers.
  - The site a linked import came from was kept for 30 days in the logs, and is now kept for good, even when the import is discarded.
- **Revisit when:** Someone other than the developer wants the numbers (build a screen). A feature turns on prompt caching. A second household arrives (DEC-17).
- **Cross-refs:** DEC-17, DEC-29, DEC-75, DEC-77, DEC-104 (amended), DEC-106, DEC-108 (amended), DEC-110, DEC-117 (amended); FEAT-82, FEAT-85; cross-cutting #3, #15, #22.

---

## Most Worth Deep Consideration on Revisit

The following decisions are genuine tradeoffs whose costs are accepted today but plausibly become binding. They are the most likely candidates for re-evaluation as the project moves beyond v1, and the most likely to invalidate downstream features if changed.

- **DEC-17 — Single-household MVP / no scope threading.** The right multi-tenancy mechanism (RLS? subdomain routing? membership join table?) depends on what multi-tenancy *means* when it arrives. Pre-building an abstraction risks fitting none. The cost: every domain query has to be rewritten when the constant becomes a session-derived value. The trigger condition (a concrete second-household requirement) is the right one, but be aware that touching this affects every read.

- **DEC-22 — No recipe snapshotting on slot assignment.** Recipe edits propagate to past plans. Cheap today; the right answer if past-plan integrity is ever required for an external reason (regulatory, sharing, public archive) becomes a substantial migration — copy-on-assign storage and ingredient-mutation path changes.

- **DEC-36 — Last-write-wins on shopping-list check-state.** The plan accepts "last device to sync wins" for line items in the offline mutation queue. The likely first user-visible bug — "I just checked that and it came back unchecked" — is the trigger to design CRDT-lite for this surface. Until then, this is the explicitly-named MVP limitation most likely to actually bite.

- **DEC-41 / DEC-42 / DEC-114 — Passwordless email-code auth on Better Auth.** Two coupled bets: passwordless removes a class of risk in exchange for total dependence on email deliverability; Better Auth saves time today at the cost of young-library risk. Either failure has a documented escape path (Postmark fallback; Lucia migration). Both should be reviewed if Better Auth's release cadence stalls *or* if a Resend deliverability incident materially degrades sign-in.

- **DEC-64 — Auto-stop with 3-second cold-start budget.** A measurement-gated decision. Phase 6 measurement is the formal trigger, but lived experience may diverge from measured budgets. Worth a follow-up after a month of real use, not just the measurement run. Interacts with pool size (DEC-71) and machine class (cross-cutting concern #18).

- **DEC-65 — No staging environment.** The most-likely-to-cause-a-bad-day decision. Testcontainers + rehearsed restore drills mitigate but don't replace a staging tier. The trigger ("one production data-loss incident") is correct but reactive; consider whether scheduling a quarterly migration-replay drill against a throwaway DB is a cheap proactive supplement.

- **DEC-31 — Quantity-bound shopping list check reset.** The decision is reasonable, but it interacts with DEC-22 (recipe edits propagate). A typo correction on a recipe mid-shop can re-uncheck items. The trigger ("user feedback says it surprises rather than helps") may take a while to surface — worth proactive observation in the first few weekly shops.

- **DEC-37 — Single-shop assumption for shelf-life.** The model is correct for one-shop weeks. Top-up shops surface as warning noise. The upgrade path (`shop_date` on plans) is named; the trigger is qualitative. Worth instrumenting: count how often a plan's shelf-life warnings are dismissed without action, as a quantitative proxy.

- **DEC-50 / DEC-68 — Cloudinary lock-in.** Vendor lock-in accepted at household scale. The migration cost grows with the asset library — moving away later means re-uploading and re-URL-ing every recipe image. If the project audience ever expands beyond the household, plan for a sooner-than-comfortable migration window.

- **DEC-23 — Two-level batch-cooking model (no nesting).** The current model is sufficient for the cooking patterns surfaced so far. A "stock that feeds a sauce that feeds a meal" pattern would force the question of whether to allow nesting (with cycle detection and recursive traversal) or to introduce a distinct "prep step" abstraction. The latter may be the better answer; revisit deliberately rather than reflexively extending the existing model.
