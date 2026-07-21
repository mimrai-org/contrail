import { MAX_TRAJECTORY_VECTORS, queryTrajectory } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the Trajectory: one aircraft's ordered State Vectors
 * across an interval.
 *
 * Unlike the bbox endpoints, `from`/`to` are required. A Trajectory has no
 * sensible default interval — "the last 90 seconds of one aircraft" is three
 * points, which is not a path — so an omitted interval is a caller mistake,
 * not something to paper over with a default.
 */
const bodySchema = z.object({
  icao24: z.string(),
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  limit: z.number().int().min(1).max(MAX_TRAJECTORY_VECTORS).optional(),
});

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  let result;
  try {
    result = await queryTrajectory(parsed.data);
  } catch (error) {
    // Malformed addresses and contradictory intervals surface as RangeError
    // from the query layer. That is a bad request, not a server fault.
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  const { vectors, truncated } = result;

  // `rows` rather than `vectors` so the component can use the shared useQuery
  // hook. `notice` is the same honest-empty channel the Livemap uses: a path
  // that stops early must say why, or it reads as an aircraft that vanished.
  if (truncated) {
    return Response.json({
      rows: vectors,
      truncated,
      notice: `Showing the first ${vectors.length.toLocaleString()} State Vectors of a longer interval. Narrow the interval to see the rest.`,
    });
  }

  if (vectors.length === 0) {
    return Response.json({
      rows: vectors,
      truncated,
      notice: `No State Vectors recorded for ${parsed.data.icao24} between ${parsed.data.from} and ${parsed.data.to}.`,
    });
  }

  return Response.json({ rows: vectors, truncated });
}
