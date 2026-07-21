import { DEMO_WINDOW } from "@repo/db";

/**
 * Whether an asked-for interval can be answered from the Window at all.
 *
 * The prompt already tells the model to check this before calling. This is the
 * same rule enforced a second time, at the tool, because the two failures are
 * not equally recoverable: a model that miscomputes "yesterday afternoon" gets
 * back an empty list, and an empty list reads exactly like "I looked and there
 * was nothing unusual". That sentence is false, confident, and indistinguishable
 * from a true one — so the tool has to be the thing that knows.
 *
 * Returns `null` when the interval is fully inside the Window and nothing needs
 * saying.
 */
export function describeWindowOverlap(from: string, to: string): WindowOverlap | null {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  // Malformed dates are the query layer's error to raise, with its own message.
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;

  const windowFrom = Date.parse(DEMO_WINDOW.from);
  const windowTo = Date.parse(DEMO_WINDOW.to);

  if (toMs <= windowFrom || fromMs >= windowTo) {
    return {
      outcome: "outside",
      note:
        `This interval lies entirely outside the analysis Window. Flight events exist ` +
        `only for ${DEMO_WINDOW.from} to ${DEMO_WINDOW.to}; there is no event data for ` +
        `${from} to ${to} — not "nothing unusual happened", but nothing recorded to ` +
        `search. Tell the user that plainly and offer the Window's dates instead. Do ` +
        `not describe this as having found no anomalies.`,
    };
  }

  if (fromMs < windowFrom || toMs > windowTo) {
    return {
      outcome: "partial",
      note:
        `This interval extends past the analysis Window (${DEMO_WINDOW.from} to ` +
        `${DEMO_WINDOW.to}). Results cover only the overlapping part. Say which ` +
        `interval you are actually describing, and do not present it as covering ` +
        `everything the user asked for.`,
    };
  }

  return null;
}

export interface WindowOverlap {
  outcome: "outside" | "partial";
  note: string;
}
