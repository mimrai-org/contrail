# `states` solo con datos live; Monday Snapshots descartados

Status: accepted — supersede ADR-0002

El research del bucket S3 de OpenSky reveló que los Monday Snapshots dejaron de publicarse el 2022-06-27: como fuente "fresca" están muertos, y como histórico duplicaban la era que ya cubre `flights` (Capa A, 2019–2022). Decidimos descartarlos por completo: `states` almacena únicamente lo que la Ingestión (Live Poll) acumula desde hoy — sin columna `source`, sin loader de snapshots, sin la trampa del TTL condicional. La profundidad histórica del producto la aportan `flights` (estática) y la propia memoria viva que Contrail acumula.

## Consequences

- ADR-0002 (tabla unificada con `source`) queda superseded: con una sola fuente no hay nada que unificar. Reintroducir una segunda fuente sería un `ALTER TABLE ADD COLUMN source` — trivial.
- La comparativa "hoy vs mismo lunes del año pasado" muere; la línea base pasa a ser intra-semana (hoy vs ayer) y el contraste con la era COVID de `flights`.
- El replay ("las últimas N horas") pasa a ser el visual que solo existe gracias a la memoria acumulada — el argumento central del 25% de uso de ClickHouse.
