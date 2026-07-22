import type { EventExtent } from "@repo/db";

/**
 * Whether an asked-for interval can be answered from the retained event history
 * at all.
 *
 * The prompt already tells the model to check this before calling. This is the
 * same rule enforced a second time, at the tool, because the two failures are
 * not equally recoverable: a model that asks about a period we never observed
 * gets back an empty list, and an empty list reads exactly like "I looked and
 * there was nothing unusual". That sentence is false, confident, and
 * indistinguishable from a true one — so the tool has to be the thing that
 * knows.
 *
 * Events now accumulate rather than living in a fixed window, so the bounds come
 * from the actual retained extent (`queryEventExtent`), passed in so this stays
 * a pure, testable function. `extent` is `null` when no events have been
 * detected yet at all.
 *
 * Returns `null` when the interval is fully inside the retained history and
 * nothing needs saying.
 */
export function describeWindowOverlap(
  from: string,
  to: string,
  extent: EventExtent | null,
): WindowOverlap | null {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  // Malformed dates are the query layer's error to raise, with its own message.
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;

  if (extent === null) {
    return {
      outcome: "outside",
      note:
        `No flight events have been detected yet — the detector has not produced ` +
        `anything over the ingested data so far (a fresh start, or ingestion not ` +
        `yet flowing). Tell the user there is no event history to search yet; do ` +
        `not describe this as having found no anomalies.`,
    };
  }

  const extentFrom = Date.parse(extent.from);
  const extentTo = Date.parse(extent.to);

  if (toMs <= extentFrom || fromMs >= extentTo) {
    return {
      outcome: "outside",
      note:
        `This interval lies outside the retained event history. Detected events ` +
        `span ${extent.from} to ${extent.to}; there is no event data for ${from} ` +
        `to ${to} — not "nothing unusual happened", but nothing recorded to ` +
        `search (before observation began, or still in the future). Tell the user ` +
        `that plainly and offer the observed range instead. Do not describe this ` +
        `as having found no anomalies.`,
    };
  }

  if (fromMs < extentFrom || toMs > extentTo) {
    return {
      outcome: "partial",
      note:
        `This interval extends past the retained event history (${extent.from} to ` +
        `${extent.to}). Results cover only the overlapping part. Say which interval ` +
        `you are actually describing, and do not present it as covering everything ` +
        `the user asked for.`,
    };
  }

  return null;
}

export interface WindowOverlap {
  outcome: "outside" | "partial";
  note: string;
}
