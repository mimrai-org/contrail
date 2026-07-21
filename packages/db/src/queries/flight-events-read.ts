import { clickhouse } from "../client";
import { EVENT_KINDS, type EventKind, type FlightEventRow } from "./flight-events";
import { assertIcao24, assertInterval } from "./validate";

/**
 * The Events belonging to one aircraft's Trajectory.
 *
 * Kept out of `flight-events.ts` on purpose: that module is the contract the
 * detectors, the detection task and the ranking query all share, and it stays
 * types-only. This is a read, and reads belong with the question being asked —
 * here, "what happened on this path, so the Trajectory can mark it".
 *
 * Not the ranking query (ticket 10). No percentiles, no peer population: these
 * Events are already scoped to one aircraft, so ordering them by anything but
 * time would put a marker sequence out of order with the path it annotates.
 */

export interface FlightEventsParams {
  icao24: string;
  /** Inclusive ISO 8601 start — the same interval the Trajectory was read over. */
  from: string;
  /** Exclusive ISO 8601 end. */
  to: string;
  /** Restrict to one kind. Omit for all three. */
  kind?: EventKind | null;
}

/**
 * Events overlapping `[from, to)` for one aircraft, ordered by start.
 *
 * **Overlapping**, not contained: an Event is an interval, and an orbit that
 * began before the Trajectory's start is still visible on the drawn path. A
 * containment test would silently drop exactly the long behaviours the
 * detectors exist to find.
 *
 * `flight_events` is `ORDER BY (kind, started_at, icao24)`, so filtering on
 * `icao24` alone is not a primary-key prefix — this is a full scan. That is
 * deliberate and cheap: the whole Window yields a few hundred rows (migration
 * 0010), and adding an index to avoid scanning a table that fits in one
 * granule would cost more than it saves.
 */
export async function queryFlightEvents({
  icao24,
  from,
  to,
  kind,
}: FlightEventsParams): Promise<FlightEventRow[]> {
  const address = assertIcao24(icao24);
  const { fromEpoch, toEpoch } = assertInterval(from, to);
  if (kind != null && !EVENT_KINDS.includes(kind)) {
    throw new RangeError(
      `kind must be one of ${EVENT_KINDS.join(", ")}, got ${JSON.stringify(kind)}`,
    );
  }

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          event_id,
          icao24,
          callsign,
          kind,
          toUnixTimestamp(started_at) AS started_at,
          toUnixTimestamp(ended_at) AS ended_at,
          magnitude,
          lon,
          lat,
          alt_m,
          points
      FROM flight_events
      WHERE icao24 = {icao24: String}
        AND started_at <  toDateTime({toEpoch: UInt32})
        AND ended_at   >= toDateTime({fromEpoch: UInt32})
        AND ({kind: String} = '' OR kind = {kind: String})
      ORDER BY started_at ASC
    `,
    format: "JSONEachRow",
    query_params: { icao24: address, fromEpoch, toEpoch, kind: kind ?? "" },
  });

  return resultSet.json<FlightEventRow>();
}
