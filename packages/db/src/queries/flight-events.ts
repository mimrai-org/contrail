/**
 * The `flight_events` contract, shared by the three parties that touch it:
 * the detectors (ticket 05) that produce Events, the detection task
 * (ticket 06) that publishes them, and the ranking query (ticket 10) that
 * turns them into Anomalies.
 *
 * Types only — no queries live here. Ranking is deliberately not precomputed
 * (spec §4), so the read side belongs with the question being asked.
 */

/**
 * The three kinematic detectors (spec §5). Signal dropout is deliberately NOT
 * a kind: at a p50 inter-vector gap of 25 s, gaps are OpenSky receiver
 * coverage, not aircraft behaviour, and presenting them as anomalies would be
 * false.
 */
export const EVENT_KINDS = ["orbit", "vertical_rate", "sharp_turn"] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * What `magnitude` means for each kind, in the units it actually carries.
 *
 * Comparable **within a kind only** — there is no cross-kind score, because
 * ranking happens within a kind and the agent picks the kind. Surfacing a
 * magnitude in the UI without its unit would be a number with no meaning, so
 * this map exists to be rendered, not just read.
 *
 * Ticket 10 tried to add one and backed it out. Dividing by each kind's median
 * cancels the unit but not the incommensurability: magnitudes are censored at
 * each detector's own threshold, so the normalisers that look principled
 * (ratio-to-median, robust z) crown different winners. `queryAnomalyRanking`
 * carries the reasoning, and returns the top Events *per kind* rather than one
 * merged list.
 */
export const MAGNITUDE_UNITS: Record<EventKind, string> = {
  orbit: "degrees of turn per minute",
  vertical_rate: "metres per second (negative = descent)",
  sharp_turn: "degrees per second",
};

/**
 * One **Event**: a kinematic fact about one aircraft's trajectory at a
 * specific time. Not an **Anomaly** — that is the ranked interpretation the
 * agent presents, computed live from these rows.
 */
export interface FlightEventRow {
  /**
   * Stable hex identity, derived from (kind, icao24, started_at) and unchanged
   * across a rebuild. A String, not a UInt64: clickhouse-js leaves 64-bit
   * integers unquoted in JSON, so a numeric id would round past 2^53 on the
   * way into JavaScript.
   */
  event_id: string;
  icao24: string;
  callsign: string;
  kind: EventKind;
  /** Epoch in UTC seconds. */
  started_at: number;
  /** Epoch in UTC seconds. */
  ended_at: number;
  /** See MAGNITUDE_UNITS — meaningless without its kind. */
  magnitude: number;
  /** Representative point for map placement; the path itself lives in `states`. */
  lon: number;
  lat: number;
  /** null = altitude absent, which is not 0 m. */
  alt_m: number | null;
  /** State Vectors backing the event — a 4-point artifact reads differently to a 90-point behaviour. */
  points: number;
}
