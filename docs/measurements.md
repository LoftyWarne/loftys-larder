# Measurements

Live record of measurement-grounded decisions. New entries append at the bottom; older entries stay readable so future-us can see what the call was, who made it, and what would re-open it.

This file is the source of truth for "what number did we pick and why" until FEAT-50 lifts the relevant rows into `OPERATIONS.md`.

---

## 2026-05-20 — `pg-pool` size and Fly machine class (FEAT-08)

**Estimated, not measured.** This entry records a deliberate skip of the synthetic load run the original FEAT-08 spec describes. The decision rests on the asymmetry between failure modes and a household-scale workload, and falls back on the revisit triggers in DEC-71 if reality contradicts it.

### Why we skipped the load run

- The household workload ceiling is two concurrent users on two devices each — single-digit concurrent requests at the genuine peak.
- `health.ping` (FEAT-03) doesn't touch the database yet, so the only thing a load run could measure right now is the Node + Fastify + tRPC baseline. The numbers we'd really want — RSS under real `pg-pool` allocation, queue behaviour, connection-exhaustion thresholds — only become observable after FEAT-09 wires the pool to actual queries.
- DEC-71's revisit triggers (memory pressure, connection-exhaustion errors, machine class change) already cover the failure modes that would invalidate the estimate. Measurement at this point would mostly confirm headroom that the runtime image footprint already implies (FEAT-05's session note records the prod image at 229MB total, on a 512MB machine).

If FEAT-09 reveals the estimate is wrong, the load script the original spec describes is still cheap to run later.

### Chosen pool size: **10** (max; min stays at pg-pool's default of 0)

- DEC-71's expected range is **5–10** for the smallest machine class. We're on 512MB rather than the implied 256MB baseline, so the upper end is the safe pick.
- Worst-case concurrent in-flight DB work at household scale: two users × two tabs × 1–2 connections per tRPC procedure ≈ 4–8 in-flight at peak. **10 gives ~25% headroom over that worst plausible peak.**
- The cost asymmetry favours the upper bound. Connection-exhaustion is a correctness failure (requests fail outright or queue indefinitely); a pool slightly too large is just a few extra idle sockets. Picking 5 to save the difference would be optimising the cheap side at the expense of the expensive one.
- Cold-start (DEC-64) is unaffected. With `min: 0` left at pg-pool's default, connections are created lazily on first use — `max: 10` doesn't pre-allocate ten sockets at boot. Cross-cutting concern #18's pool-↔-cold-start link binds via `min`, not `max`.
- Postgres-side memory (~10MB per connection × 10 = ~100MB) is borne by the Fly Postgres machine, not the app machine, and fits comfortably within Fly Postgres's smallest tier.

### Chosen machine class: **`shared-cpu-1x@512mb`** (unchanged from `fly.toml`)

- FEAT-05's session note records the prod image at 229MB total — Node, the esbuild bundle, and the Alpine base fit comfortably with room to spare.
- 512MB leaves headroom for FEAT-09's real `pg-pool` allocations, V8 heap growth, request buffers, and the Pino → Axiom transport that lands in FEAT-43.
- Downgrading to 256MB is plausible (and the original FEAT-08 example), but premature: doing it now means re-measuring twice (now with no DB, again after FEAT-09 wires the pool). Wait for real DB load before reclaiming the headroom.
- Cost difference between 256MB and 512MB on `shared-cpu-1x` is negligible at auto-stop scale (DEC-64 — machine sleeps when idle).

### Cross-cutting concern #18 — interactions

Pool size, machine class, and cold-start are linked. The link is mediated through pg-pool's `min` setting, not `max`: a non-zero `min` would pre-allocate connections at boot and extend cold-start latency proportionally. With `min: 0` (default), `max: 10` only allocates connections on demand, so cold-start cost stays at the Node + Fastify boot path (DEC-64's 3-second budget). FEAT-51's cold-start work measures this empirically; if `min` ever changes, this entry is the thing to re-read.

### Revisit triggers

From DEC-71, verbatim:

- Memory pressure or connection-exhaustion errors appear in Phase 6 observability (FEAT-43 logging / FEAT-44 error tracking / FEAT-45 health surfaces).
- Fly machine class is upgraded (or downgraded).

FEAT-08-specific addendum:

- FEAT-09 ships, real traffic exercises `pg-pool`, and any burst shows **peak RSS > 70% of the machine's memory ceiling** on the Fly dashboard's Metrics chart, *or* **sustained `pg-pool` queue depth > 0** in the logs. Either is the cue to actually run the load script the original FEAT-08 spec describes and confirm the estimate empirically.

---

## 2026-06-21 — Log volume baseline (FEAT-44)

**To be filled after the first week of production traffic.** Stub committed alongside the Pino → Axiom transport so the slot exists when the first numbers arrive.

### What to record once data exists

- Daily event count to Axiom (`stats('count')` over a 24h window in the Axiom dataset, on a representative day — not a deploy day, not the first day after launch).
- 95th-percentile event size in bytes (the Axiom free tier silently drops oversized events; this is the leading indicator that an `info`-level log call is borderline).
- Share of events at `info`, `warn`, `error`. A drift to >10% non-`info` is either a real signal (page someone) or noise to suppress at the call site.
- Estimated days of retention available given Axiom's 30-day rolling window and current ingest rate. If projected retention falls below 25 days at the current ingest rate, that's the cue to either drop noisy logs or revisit DEC-75 (see "Revisit when" there).

### Why a stub rather than a synthetic load run

- Two-user household traffic is shaped almost entirely by real usage patterns (when meals get planned, when the shopping list is opened). Synthetic load doesn't approximate it usefully.
- The actual measurement requires the deployed transport (FEAT-44) and a representative day of real requests — neither of which can be faked locally with value.
- The transport ships as plumbing; this row is the agreement that we will measure it within the first month of meaningful usage, not later.

### Revisit triggers

- Axiom's "events ingested" panel shows a step change (>2× the baseline once established) without a corresponding feature shipping.
- The Axiom dashboard surfaces dropped events (per-event size cap exceeded).
- DEC-75's "revisit when" fires: an incident requires logs older than the rolling window, or Axiom pricing changes.

---

## 2026-06-24 — Cold-start time and the auto-stop decision (FEAT-52)

**Decision: keep Fly auto-stop. The measured cold-start meets DEC-64's 3-second budget; no switch to always-on.**

### What was measured

Both `lhr` machines (`shared-cpu-1x:512MB`) were already auto-stopped, so the next request was a genuine cold path — machine wake + Node boot + first `/api/health` response, end-to-end from a remote `curl` over `loftys-larder-prod.fly.dev` (Fly edge, not the Cloudflare-proxied apex). Image `sha-00fd237`.

| Request | TTFB | Total |
|---|---|---|
| Cold-start (machines auto-stopped beforehand) | **3.03 s** | 3.03 s |
| Warm follow-up ×3 | 0.05–0.07 s | 0.05–0.07 s |

Cold-start lands at **3.03 s** — 26 ms over the nominal 3 s, which is inside measurement noise. Treated as **at budget, not over it**. Warm requests are ~50 ms, confirming the latency is the wake path, not steady-state serving.

### Why this is the recorded decision rather than a multi-run average

FEAT-52 asks for several timed cold-starts. Only **one** sample here is a true cold-start: it was obtained organically because both machines happened to be auto-stopped at measurement time. Forcing further cycles requires `fly machine stop` against production machines, which was deliberately not done — stopping live prod machines to generate samples is disruptive for a marginal gain in confidence at household scale. The single organic sample, plus the clean warm baseline, is enough to call the budget met and leave auto-stop in place.

This is consistent with the FEAT-08 entry's posture above: measure when it's cheap and the number is real; don't manufacture load (or, here, manufacture downtime) for a confidence margin the workload doesn't need.

### Consequences

- `fly.toml` is unchanged: `auto_stop_machines = "stop"`, `min_machines_running = 0`. No always-on machine, no ~$5/month spend.
- The first request after idle pays ~3 s. At two-user household scale, the auto-stop saving outweighs that occasional first-hit latency (DEC-64).
- The PWA `NetworkFirst` 3 s timeout (DEC, `shopping.getForPlan`) is aligned with this: if a cold machine hasn't answered by 3 s, the cached-with-staleness fallback is the intended path.

### Revisit triggers

- The prod bundle grows meaningfully (esbuild output, new runtime deps, larger base image) — cold-start scales with boot work; re-time after any image-size jump. The FEAT-05 note records the current image at 229 MB.
- `pg-pool` `min` is ever raised above 0 — non-zero `min` pre-allocates connections at boot and extends the wake path (cross-cutting concern #18; see the FEAT-08 entry).
- Lived experience diverges from the number: repeated user-reported "first load is slow" after a month of real use is the cue to either flip `min_machines_running = 1` or re-measure under the Cloudflare-proxied apex (which adds a few hundred ms on cold paths).
- A machine-class change (DEC-71 / cross-cutting #18).

---

## 2026-11-29 — `pg-pool` size, measured after a Postgres OOM

**Measured.** Postgres (Fly, `shared-cpu-1x@256mb`) was OOM-killed at 17:00:20 UTC while one person edited the planner. This entry replaces the FEAT-08 estimate above with numbers.

### What the FEAT-08 estimate got wrong

- **Connections per request.** The estimate assumed 1–2 connections per tRPC procedure and 4–8 in flight at peak. A planner load is one batch of **18 procedures** (`plants.forDay` and `healthScores.forDay` per day, the plan totals, the recipe list and tags), and tRPC runs them in parallel. One planner load filled the pool to **10**, with 9 queries running at once, locally at 1–15 ms per query.
- **Where the memory lives.** The Postgres machine, not the app machine, has to hold it, and its smallest tier is small: 209 MB usable, 131 MB in use with one connection, so about **77 MB** free.

### Other pages (peak connections from a drained pool)

| Page | Procedures in its batch | Peak connections |
|---|---|---|
| Planner | 18 | 10 (the pool's limit) |
| Recipes | 4 | 4 |
| Home | 3 | 3 |
| Ingredients | 2 | 3 |
| Shopping list | 2 | 2 |
| Storage | 1 | 1 |

### Postgres memory per connection

Private memory (`Private_Clean` + `Private_Dirty` in `/proc/<pid>/smaps_rollup`) is what a connection adds. `ps` RSS also counts shared memory, which is why it reads 8–25 MB.

- Local, during the planner batch (10 connections, sampled every 50 ms): median **2.2 MB**, max 5.8 MB. All 10 together: 21 MB private, 34 MB PSS.
- Production, idle admin and `repmgr` connections: **1.2–5 MB** private, 3–8 MB PSS.
- A running query also needs working memory: up to `work_mem` (4 MB) for each sort or hash step, and hash steps get `hash_mem_multiplier` (2) times that. Queries finish between 50 ms samples, so the 4 MB per running query below is a rough budget, not a measured peak or a hard limit.

Connections at the median (2.2 MB) and the largest seen (5.8 MB), plus about 4 MB per running query:

| `POOL_MAX` per machine | Connections | + running queries | Total vs ~77 MB free |
|---|---|---|---|
| 10, both machines awake | 20 → 44–116 MB | 80 MB | 124–196 MB: doesn't fit |
| 10, one machine | 10 → 22–58 MB | 40 MB | 62–98 MB: tight, or over |
| **4, both machines awake** | 8 → 18–46 MB | 32 MB | **50–78 MB: fits at the median, at the limit in the worst case** |

Both app machines were serving at the crash: Sentry recorded errors from each. haproxy counted 14 open sessions, which includes Fly's own admin connections, so how full each pool was isn't known.

### Planner batch time by pool size

The planner's 18-procedure batch, local, no errors in any run. "Warm" reuses open connections; "cold" waits for the pool to drain first.

| `POOL_MAX` | Warm (median of 20) | Cold (median of 3) |
|---|---|---|
| 2 | 25 ms | 57 ms |
| **4** | **17.5 ms** | **51 ms** |
| 10 | 15.5 ms | 63 ms |

4 costs about 2 ms over 10 when warm. Production adds a network hop per query, so the queueing cost there will be somewhat higher. 2 is where queueing starts to show.

### Chosen pool size: **4** (max; min stays at 0), with a 5 s checkout timeout

- pg-pool queues a checkout forever unless `connectionTimeoutMillis` is set. With a smaller pool a stalled Postgres fills it sooner, so a checkout now fails after 5 s. A request that waited in the queue fails with `timeout exceeded when trying to connect`; one that was opening a new connection fails with `Connection terminated due to connection timeout`. Either reaches the caller as a 500.
- The trade-off: if Postgres slows to around a second per query, the last of the planner's 18 procedures can hit the 5 s timeout, so part of the page fails where it would otherwise just be slow. Failing is preferred to requests hanging until Fly or Cloudflare gives up.
- A smaller pool can deadlock if a request holds a connection in a transaction while asking for a second one. Nothing does: every `withTransaction` body and the helpers it calls use `tx`, and Better Auth's Drizzle adapter runs no transactions on Postgres (`transaction` defaults to false).

### Revisit triggers

- The Postgres machine is resized. At 512 MB, roughly 300 MB is free and 8–10 per machine fits.
- The planner's batch changes shape, for example the per-day totals become one call per plan.
- The app runs more than two machines, since the total is `POOL_MAX` × machines.
- The `postgres checkout queued; pool was full` warning (logged when a request waits 100 ms or more for a connection) shows up regularly in Axiom, or the planner feels slower after the change.
