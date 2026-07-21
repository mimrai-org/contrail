/**
 * The **Window**: the fixed interval of `states` the SkyLens demo inhabits.
 *
 * One definition, two readers — the read layer resolves it into SQL, and the
 * agent prompt states it to the model. Never copy these dates; import them.
 *
 * This is NOT a pinned server clock. Ingestion keeps running and `states`
 * carries no TTL (`SharedMergeTree`, `PARTITION BY toYYYYMMDD(ts)`), so these
 * absolute timestamps stay queryable while the UI goes on telling the truth
 * about what "now" means. A question asked in wall-clock terms ("yesterday")
 * does not land here by accident — the agent has to reach for the Window
 * deliberately.
 *
 * Distinct from `Bounding Box` (space) and from a component's own lookback.
 */
export const DEMO_WINDOW = {
  /** Inclusive start, UTC. */
  from: "2026-07-20T13:00:00Z",
  /** Exclusive end, UTC — intervals are half-open, see `resolveTimeWindow`. */
  to: "2026-07-20T18:00:00Z",
} as const;

export type DemoWindow = typeof DEMO_WINDOW;
