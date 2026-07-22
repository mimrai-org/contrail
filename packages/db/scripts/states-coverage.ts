import { clickhouse, closeClickHouse } from "../src/client";

/** Ad-hoc: what does `states` actually cover right now? Latest/earliest ts and
 * the row count in each of the last 12 hours, so we can pick a detection
 * interval that has data. Throwaway — safe to delete. */
try {
  const span = await (
    await clickhouse().query({
      query: `
        SELECT
          toUInt64(count())                     AS rows,
          toString(min(ts))                     AS earliest,
          toString(max(ts))                     AS latest,
          toString(now())                       AS server_now,
          toUInt64(dateDiff('minute', max(ts), now())) AS staleness_min
        FROM states`,
      format: "JSONEachRow",
    })
  ).json();
  console.log("coverage:", span[0]);

  const recent = await (
    await clickhouse().query({
      query: `
        SELECT toString(toStartOfHour(ts)) AS hour, toUInt64(count()) AS rows
        FROM states
        WHERE ts >= now() - INTERVAL 24 HOUR
        GROUP BY hour ORDER BY hour`,
      format: "JSONEachRow",
    })
  ).json();
  console.log("last 24h by hour:", recent);
} finally {
  await closeClickHouse();
}
