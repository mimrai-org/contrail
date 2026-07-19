# @repo/jobs

Contrail's Trigger.dev tasks. Today: the live OpenSky → ClickHouse Ingestion
(`ingest-live`), per ADR-0004 (live-only states) and ADR-0005 (CONUS, two
accounts in round-robin).

## How `ingest-live` works

- Each run performs 40 Live Polls against `/states/all` (CONUS Bounding Box)
  and then **self-chains** by triggering the next run — bounded runs
  (~30 min) that stay readable in the dashboard, with
  `queue.concurrencyLimit: 1` so two pollers never burn credits at once.
- Cadence: 45 s with both accounts healthy; 90 s with one; on a 429 the
  account is put aside for whatever `X-Rate-Limit-Retry-After-Seconds` says
  (`src/opensky/rotation.ts`, a pure policy with tests).
- OAuth2 client-credentials with a per-account cache and refresh driven by
  `expires_in` (`src/opensky/token-manager.ts`); 401 → refresh + one retry.
- Positional OpenSky mapping → `StateInsert` from `@repo/db`
  (`src/opensky/map-states.ts`): vectors without a position are discarded,
  missing telemetry is preserved as `null` (zeros are never invented),
  `ts` = the poll's epoch in seconds.
- Hardened HTTP (`src/opensky/http.ts` + `parse.ts`): per-request timeout,
  run cancellation signal, backoff retries for network errors and 5xx, and
  runtime validation of responses (a malformed 200 is a `ProtocolError`,
  not an empty poll).
- The rotation state (Retry-After, per-account failures, round-robin) rides
  the successor run's payload AND is checkpointed to run metadata before
  every wait: attempt retries and `onFailure` recovery resume from the
  latest snapshot, not the payload the run started with. A rejected OAuth
  credential (400/401/403 on the token endpoint) is a typed error that
  penalizes the account instead of tripping the global circuit — and only a
  poll that actually inserted rows resets that circuit.
- Layered continuity: if a run dies after its retries, `onFailure` re-chains
  in 5 min (idempotent, except on broken config); and for the states that
  hook never sees (crash, system failure, cancel, maxDuration), the
  **watchdog** `ingest-watchdog` (cron every 5 min) reconciles and restarts
  the chain when no run is alive. The queue with `concurrencyLimit: 1` is
  NOT a singleton (it releases its slot during waits): chain uniqueness
  comes from (1) every root-creating entrypoint deduping server-side on a
  global idempotency key bucketed per 10 min, (2) a `chain:<id>` tag that
  successors/recoveries propagate, and (3) the watchdog cancelling every
  run that does not belong to the oldest live chain (`src/chain.ts`).

## Commands

```sh
bun run dev           # trigger dev (pinned local CLI; runs on Node via shebang)
bun run deploy        # trigger deploy
bun test              # tests for the pure seams (http, parse, mapping, tokens, rotation, accounts)
bun run ingest:start  # starts the chain unless one is alive (idempotent per 10-min bucket)
bun run ingest:stop   # cancels live runs (note: the watchdog revives the chain in ≤5 min)
```

> The CLI is invoked through its local bin (not `npx`): the root `devEngines`
> requires bun as the package manager and npm refuses to run inside the repo.
> The bin has a Node shebang, which is what Trigger requires (ticket 03).
> CLI, SDK and build are pinned to the same exact version.

## Env vars (`packages/jobs/.env.local`, gitignored)

`trigger dev` loads `.env` / `.env.local` from this directory; for deploys
they go in the Trigger dashboard (Environment Variables).

The project ref is not a secret and lives literally in `trigger.config.ts`
(the CLI evaluates the config before loading `.env` files).

```
TRIGGER_SECRET_KEY=tr_dev_...   # only for scripts that trigger tasks
CLICKHOUSE_URL=https://...:8443
CLICKHOUSE_USER=...
CLICKHOUSE_PASSWORD=...
OPENSKY_CLIENT_ID=...
OPENSKY_CLIENT_SECRET=...
OPENSKY_CLIENT_ID_2=...
OPENSKY_CLIENT_SECRET_2=...
```
