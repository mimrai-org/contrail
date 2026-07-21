import { queryLivePlanes, queryStatesCoverage } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the Livemap.
 *
 * This is the other half of "props carry parameters, never datasets": the agent
 * emits a bounding box and a window, and the component resolves them here. The
 * thousands of state vectors this returns never pass through the model.
 */
const bodySchema = z.object({
  bbox: z
    .object({
      latMin: z.number().min(-90).max(90),
      latMax: z.number().min(-90).max(90),
      lonMin: z.number().min(-180).max(180),
      lonMax: z.number().min(-180).max(180),
    })
    .nullish(),
  // No `.default()` here on purpose. The default has to be applied *after*
  // the sinceSeconds/interval conflict is detected, or an omitted lookback
  // would arrive at the query layer indistinguishable from an explicit one
  // and every from/to request would look like a conflict.
  sinceSeconds: z.number().int().min(45).max(3600).nullish(),
  /** Absolute interval, half-open [from, to). Mutually exclusive with sinceSeconds. */
  from: z.iso.datetime({ offset: true }).nullish(),
  to: z.iso.datetime({ offset: true }).nullish(),
  limit: z.number().int().min(1).max(100).optional(),
});

const DEFAULT_SINCE_SECONDS = 90;

function isoOrNull(epoch: number | null) {
  return epoch === null ? null : new Date(epoch * 1000).toISOString();
}

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  const { bbox, sinceSeconds, from, to, limit } = parsed.data;
  const hasInterval = from != null || to != null;

  let rows;
  try {
    rows = await queryLivePlanes({
      bbox: bbox ?? undefined,
      // Only supply a default when no absolute interval was asked for —
      // otherwise the default itself would trip the conflict check.
      sinceSeconds: hasInterval
        ? (sinceSeconds ?? undefined)
        : (sinceSeconds ?? DEFAULT_SINCE_SECONDS),
      from,
      to,
    });
  } catch (error) {
    // The query layer rejects contradictory or malformed windows with
    // RangeError. That is a bad request, not a server fault.
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  // `limit` is a Table concern — the map wants every aircraft in the box.
  const payload = { rows: limit ? rows.slice(0, limit) : rows };

  // An interval that falls outside recorded coverage is an honest empty
  // result, not an error — but it must say so, or the map reads as "nothing
  // was flying" when it means "we were not recording". Added only on that
  // path, so the default lookback response stays byte-identical to before.
  if (hasInterval && rows.length === 0) {
    const coverage = await queryStatesCoverage();
    const notice =
      coverage.fromEpoch === null
        ? "No State Vectors are recorded yet."
        : `No State Vectors between ${from} and ${to}. Recorded coverage runs ${isoOrNull(coverage.fromEpoch)} to ${isoOrNull(coverage.toEpoch)}.`;
    return Response.json({ ...payload, notice });
  }

  return Response.json(payload);
}
