import { closeClickHouse, clickhouse } from "../src/client";
import { queryLivePlanes } from "../src/queries/live-planes";
import { queryTopRoutes } from "../src/queries/top-routes";

/**
 * Smoke end-to-end contra ClickHouse Cloud (ticket 08: "filas reales").
 * Requiere migrate + seed:flights ejecutados.
 */

try {
  const counts = await (
    await clickhouse().query({
      query: `
        SELECT
            (SELECT toUInt64(count()) FROM flights) AS flights,
            (SELECT toUInt64(count()) FROM states)  AS states
      `,
      format: "JSONEachRow",
    })
  ).json<{ flights: string; states: string }>();
  console.log(`flights: ${counts[0]?.flights} filas · states: ${counts[0]?.states} filas`);

  const routes = await queryTopRoutes({ limit: 3 });
  console.log("Top 3 rutas:");
  for (const route of routes) {
    console.log(
      `  ${route.origin} → ${route.destination}: ${route.flights} vuelos`,
    );
  }

  const planes = await queryLivePlanes({ sinceSeconds: 300 });
  console.log(`Aeronaves en vuelo (últimos 5 min): ${planes.length}`);
} finally {
  await closeClickHouse();
}
