import { queryTrafficDensity, queryTrafficDensityCoverage } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the TrafficDensity heatmap.
 *
 * Same contract as /api/live-planes: the agent emits a bounding box and a
 * window, and the component resolves them here. The thousands of cell counts
 * this returns never pass through the model.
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
  // the sinceMinutes/interval conflict is detected, or an omitted lookback
  // would arrive at the query layer indistinguishable from an explicit one
  // and every from/to request would look like a conflict.
  sinceMinutes: z.number().int().min(1).max(1440).nullish(),
  /** Absolute interval, half-open [from, to). Mutually exclusive with sinceMinutes. */
  from: z.iso.datetime({ offset: true }).nullish(),
  to: z.iso.datetime({ offset: true }).nullish(),
  limit: z.number().int().min(1).max(20000).optional(),
});

const DEFAULT_SINCE_MINUTES = 60;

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

  const { bbox, sinceMinutes, from, to, limit } = parsed.data;
  const hasInterval = from != null || to != null;

  let rows;
  try {
    rows = await queryTrafficDensity({
      bbox: bbox ?? undefined,
      // Only supply a default when no absolute interval was asked for —
      // otherwise the default itself would trip the conflict check.
      sinceMinutes: hasInterval
        ? (sinceMinutes ?? undefined)
        : (sinceMinutes ?? DEFAULT_SINCE_MINUTES),
      from,
      to,
      limit,
    });
  } catch (error) {
    // The query layer rejects contradictory or malformed windows with
    // RangeError. That is a bad request, not a server fault.
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  // An interval that falls outside recorded coverage is an honest empty
  // result, not an error — but it must say so, or the heatmap reads as
  // "nothing was flying" when it means "we were not counting". Coverage
  // comes from the density table itself, which starts when its MV did.
  if (hasInterval && rows.length === 0) {
    const coverage = await queryTrafficDensityCoverage();
    const notice =
      coverage.fromEpoch === null
        ? "No traffic density is recorded yet."
        : `No traffic density between ${from} and ${to}. Recorded coverage runs ${isoOrNull(coverage.fromEpoch)} to ${isoOrNull(coverage.toEpoch)}.`;
    return Response.json({ rows, notice });
  }

  return Response.json({ rows });
}
