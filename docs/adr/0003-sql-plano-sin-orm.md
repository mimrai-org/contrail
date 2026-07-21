# SQL plano y `@clickhouse/client`, sin ORM

Se consideró Drizzle: no tiene soporte nativo de ClickHouse — solo workarounds vía el puerto MySQL-compatible (que no cubre vistas materializadas, TTL ni funciones geoespaciales) o Waddler, la librería de SQL template tags del equipo Drizzle que sí habla ClickHouse nativo pero es capa de queries, no de migraciones. Decidimos: migraciones en SQL plano numerado (`packages/db/migrations/NNNN-*.sql`) aplicadas por un runner propio en bun que registra las aplicadas, y queries tipadas a mano sobre el cliente oficial `@clickhouse/client`.

En este hackathon el SQL visible es además un activo de evaluación ("uso profundo de ClickHouse" = 25% de la nota), no un coste a esconder tras un ORM.

## Considered Options

- Drizzle vía puerto MySQL: frágil, features de ClickHouse inaccesibles. Descartado. (El propio blog de ClickHouse desaconseja estirar ORMs OLTP —Prisma, Drizzle, SQLAlchemy— sobre OLAP: semántica de nullability y uniqueness invertida; https://clickhouse.com/blog/moosestack-does-olap-need-an-orm)
- MooseStack (Moose OLAP, Fiveonefour): la alternativa OLAP-first real — schemas tipados en TS con anotaciones ClickHouse, `sql` template literals tipados, migraciones por diff. Descartado para esta ventana: es un framework con dev loop propio, y para 2 tablas + 1 MV su motor de migraciones no amortiza la curva. Candidato serio post-hackathon.
- Waddler: posible azúcar para las queries más adelante; no resuelve migraciones. En el radar, no en la ruta crítica.
- Herramienta de migraciones externa (clickhouse-migrations, goose): dependencia y convenciones extra en plena ventana. Descartado.
