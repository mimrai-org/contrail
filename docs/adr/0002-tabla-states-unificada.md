# Una sola tabla `states` para vivo e histórico

Status: superseded by ADR-0004

Los Monday Snapshots de OpenSky y la respuesta de `/states/all` mapean casi 1:1 en columnas. En lugar de una tabla por fuente (el handbook §5 proponía `live_states` solo para el vivo), todos los State Vectors viven en una única tabla `states` con columna `source` (`live` | `monday`). Comparar "ahora vs el mismo lunes del año pasado" pasa a ser una query sobre una tabla, no un JOIN entre esquemas distintos.

## Considered Options

- Tablas separadas por fuente (handbook): esquemas duplicados y el cruce vivo↔histórico requiere JOIN; descartado.
- Tabla unificada: el coste es tolerar resoluciones temporales distintas entre fuentes (poll cada ~2 min vs snapshot cada 10 s), que las queries manejan con bucketing.

La Capa A (dataset de vuelos COVID 2019–2022) es otra entidad — Flights, no State Vectors — y conserva su propia tabla `flights` (renombrada desde `opensky` para que el nombre diga qué es).
