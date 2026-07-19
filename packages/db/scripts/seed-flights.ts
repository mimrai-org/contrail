import type { ClickHouseClient } from "@clickhouse/client";
import { createDbClient } from "../src/client";
import {
  ZENODO_RECORD_URL,
  flightlistUrl,
  selectFlightlistFiles,
  type ZenodoFile,
} from "../src/zenodo";

/**
 * Seed 100% server-side: ClickHouse Cloud descarga cada CSV de Zenodo con la
 * table function url() — nada pasa por esta máquina. ~30 ficheros, ~66M filas.
 *
 * Sin retry por fichero a propósito: un INSERT ... SELECT puede haber
 * commiteado bloques antes de fallar, y reintentarlo duplicaría filas en un
 * MergeTree sin dedup. Ante un fallo el seed aborta; recargar = --force
 * (TRUNCATE + carga completa).
 */

const CONCURRENCY = 3;
// Debe mantenerse en sincronía con migrations/0001-flights.sql. Estructura
// explícita para no depender de schema inference; los timestamps del dataset
// son ISO 8601 con offset → date_time_input_format best_effort.
const CSV_STRUCTURE = [
  "callsign String",
  "number String",
  "icao24 String",
  "registration String",
  "typecode String",
  "origin String",
  "destination String",
  "firstseen DateTime",
  "lastseen DateTime",
  "day DateTime",
  "latitude_1 Float64",
  "longitude_1 Float64",
  "altitude_1 Float64",
  "latitude_2 Float64",
  "longitude_2 Float64",
  "altitude_2 Float64",
].join(", ");

const force = process.argv.includes("--force");
const client = createDbClient({ request_timeout: 600_000 });

async function countFlights(dbClient: ClickHouseClient): Promise<number> {
  const result = await dbClient.query({
    query: "SELECT toUInt64(count()) AS n FROM flights",
    format: "JSONEachRow",
  });
  return Number((await result.json<{ n: string }>())[0]?.n ?? 0);
}

async function loadFile(name: string): Promise<void> {
  // La URL se interpola porque los argumentos de una table function no aceptan
  // query_params de forma fiable; flightlistUrl la whitelist-valida antes
  // (ver src/zenodo.ts y su test de inyección).
  const url = flightlistUrl(name);
  // 'gzip' explícito: la URL de la API acaba en /content, sin extensión .gz,
  // así que ClickHouse no puede detectar la compresión por el path.
  await client.command({
    query: `
      INSERT INTO flights
      SELECT * FROM url('${url}', 'CSVWithNames', '${CSV_STRUCTURE}', 'gzip')
    `,
    clickhouse_settings: {
      wait_end_of_query: 1,
      date_time_input_format: "best_effort",
      input_format_null_as_default: 1,
      send_progress_in_http_headers: 1,
      http_headers_progress_interval_ms: "20000",
    },
  });
  console.log(`  ✔ ${name}`);
}

try {
  const existing = await countFlights(client);
  if (existing > 0 && !force) {
    console.error(
      `flights ya tiene ${existing} filas — aborta. Usa --force para truncar y recargar.`,
    );
    process.exit(1);
  }
  if (existing > 0 && force) {
    console.log(`Truncating flights (${existing} filas)…`);
    await client.command({
      query: "TRUNCATE TABLE flights",
      clickhouse_settings: { wait_end_of_query: 1 },
    });
  }

  console.log(`Listando ficheros de ${ZENODO_RECORD_URL}…`);
  const record = (await (await fetch(ZENODO_RECORD_URL)).json()) as {
    files: ZenodoFile[];
  };
  const names = selectFlightlistFiles(record.files);
  console.log(`${names.length} ficheros flightlist. Cargando (x${CONCURRENCY})…`);

  const queue = [...names];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        await loadFile(name);
      }
    }),
  );

  console.log(`Seed completo: ${await countFlights(client)} filas en flights.`);
} finally {
  await client.close();
}
