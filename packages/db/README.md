# @repo/db

Capa de datos de Contrail sobre ClickHouse Cloud: schema, migraciones, seed y queries tipadas. Sin ORM, deliberadamente — el SQL vive visible en `migrations/` y las queries usan `@clickhouse/client` con `query_params`.

## Setup

```bash
cp packages/db/.env.example packages/db/.env.local   # y rellena los valores
bun run --cwd packages/db migrate        # aplica migrations/*.sql pendientes
bun run --cwd packages/db seed:flights   # carga el dataset COVID server-side (Cloud ← Zenodo, ~66M filas)
```

## Piezas

- `migrations/` — un statement por fichero, `NNNN-nombre.sql`; el runner registra lo aplicado en `_migrations`.
- `scripts/seed-flights.ts` — `INSERT INTO flights SELECT * FROM url(...)`: ClickHouse descarga directamente de Zenodo, nada pasa por tu máquina.
- `src/queries/` — funciones tipadas con `query_params` (nunca interpolación de valores de usuario).
- `src/insert.ts` — `insertStates()` para el job de ingesta de Trigger.

Datos: [The OpenSky Network](https://opensky-network.org) — dataset [Zenodo 5092942](https://zenodo.org/records/5092942) (uso no comercial, citar la fuente).
