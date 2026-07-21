# Sin app de API separada (Hono)

El handbook original preveía `apps/api` en Hono para auth, disparo de tasks y "Head Start". Decidimos no crearla: los route handlers de Next en `apps/web` cubren el rol de servidor, y `packages/db` lo consume únicamente `packages/jobs` (más los scripts de carga). Con 4,5 días de ventana del hackathon, un deploy y un workspace menos pesan más que la latencia que Head Start pudiera ahorrar.

## Consequences

- El grafo de dependencias queda: `jobs → db + schema`; `web → schema` (y dispara el agente vía route handler). Nadie más toca ClickHouse.
- Si el time-to-first-chunk duele, Hono puede reintroducirse después sin tocar el agente ni la capa de datos (el rol de servidor está aislado en route handlers).
