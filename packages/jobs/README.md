# @repo/jobs

Tasks de Trigger.dev de Contrail. Hoy: la Ingestión live de OpenSky → ClickHouse
(`ingest-live`), según ADR-0004 (states solo live) y ADR-0005 (CONUS, dos
cuentas en round-robin).

## Cómo funciona `ingest-live`

- Cada run hace 40 Live Polls a `/states/all` (Bounding Box CONUS) y luego se
  **auto-encadena** disparando el siguiente run — runs acotados (~30 min) y
  legibles en el dashboard, con `queue.concurrencyLimit: 1` para que nunca
  haya dos pollers gastando créditos a la vez.
- Cadencia: 45 s con las dos cuentas sanas; 90 s con una; ante 429 se respeta
  `X-Rate-Limit-Retry-After-Seconds` y la cuenta queda apartada
  (`src/opensky/rotation.ts`, política pura con tests).
- OAuth2 client-credentials con caché por cuenta y refresh por `expires_in`
  (`src/opensky/token-manager.ts`); 401 → refresh + un reintento.
- Mapeo posicional de OpenSky → `StateInsert` de `@repo/db`
  (`src/opensky/map-states.ts`): descarta vectores sin posición, telemetría
  ausente se preserva como `null` (nunca se inventan ceros), `ts` = epoch en
  segundos del poll.
- HTTP endurecido (`src/opensky/http.ts` + `parse.ts`): timeout por request,
  señal de cancelación del run, retry con backoff para red y 5xx, y
  validación runtime de las respuestas (un 200 malformado es `ProtocolError`,
  no un poll vacío).
- El estado de rotación (Retry-After, fallos por cuenta, round-robin) viaja
  en el payload del run sucesor: sobrevive al autoencadenado.
- Continuidad en capas: si un run muere tras los retries, `onFailure`
  reencadena en 5 min (idempotente, salvo config rota); y para los estados
  donde ese hook no corre (crash, system failure, cancel, maxDuration), el
  **watchdog** `ingest-watchdog` (cron cada 5 min) reconcilia con `runs.list`
  y rearranca la cadena si no hay ningún run vivo. La queue con
  `concurrencyLimit: 1` NO es un singleton (libera el slot durante los
  waits): la unicidad la dan las idempotency keys + el watchdog.

## Comandos

```sh
bun run dev           # trigger dev (CLI local pineado; corre sobre Node por shebang)
bun run deploy        # trigger deploy
bun test              # tests de los seams puros (http, parse, mapeo, tokens, rotación, cuentas)
bun run ingest:start  # arranca la cadena si no hay ya una viva (--force para saltarlo)
bun run ingest:stop   # cancela los runs vivos (ojo: el watchdog la reanima en ≤5 min)
```

> El CLI se invoca por su bin local (no `npx`): el `devEngines` del root exige
> bun como package manager y npm se niega a correr en el repo. El bin tiene
> shebang de Node, que es lo que Trigger requiere (ticket 03). CLI, SDK y
> build van pineados a la misma versión exacta.

## Env vars (`packages/jobs/.env.local`, gitignored)

`trigger.dev dev` carga `.env` / `.env.local` de este directorio; para deploy
van al dashboard de Trigger (Environment Variables).

El project ref no es secreto y va literal en `trigger.config.ts` (el CLI
evalúa el config antes de cargar los `.env`).

```
TRIGGER_SECRET_KEY=tr_dev_...   # solo para scripts que disparan tasks
CLICKHOUSE_URL=https://...:8443
CLICKHOUSE_USER=...
CLICKHOUSE_PASSWORD=...
OPENSKY_CLIENT_ID=...
OPENSKY_CLIENT_SECRET=...
OPENSKY_CLIENT_ID_2=...
OPENSKY_CLIENT_SECRET_2=...
```
