import {
  describeFlightSegment,
  MAX_TRAJECTORY_VECTORS,
  queryFlightSegment,
  queryTrajectory,
} from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the Trajectory: one aircraft's ordered State Vectors
 * across an interval.
 *
 * Time is asked for in one of two mutually exclusive ways, the same shape the
 * Livemap uses for `sinceSeconds` vs `from`/`to`:
 *
 * - `from`/`to` — an explicit interval. A Trajectory has no sensible default
 *   one ("the last 90 seconds of one aircraft" is three points, which is not a
 *   path), so when this form is used both bounds are required.
 * - `segment: "current-flight"` — resolve the Flight Segment containing the
 *   aircraft's most recent State Vector, server-side. This is what a Livemap
 *   click wants: the flight as flown, not a window someone had to guess.
 *
 * Segment mode answers with `resolvedFrom`/`resolvedTo` and the two boundary
 * causes, because a derived segment ends for five different reasons and only
 * one of them is a landing (ADR-0009). The caller must narrate the cause it is
 * given rather than calling every end an arrival.
 */
const bodySchema = z
  .object({
    icao24: z.string(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    segment: z.literal("current-flight").optional(),
    limit: z.number().int().min(1).max(MAX_TRAJECTORY_VECTORS).optional(),
  })
  .refine(
    (body) =>
      body.segment != null
        ? body.from == null && body.to == null
        : body.from != null && body.to != null,
    {
      message:
        "pass either segment:'current-flight' or both from and to — a resolved " +
        "segment and a hand-picked interval express different intents, and " +
        "honouring one silently would caption a window that is not being shown",
    },
  );

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  const body = parsed.data;

  let result;
  let segment = null;
  try {
    if (body.segment != null) {
      segment = await queryFlightSegment(body.icao24);
      // No airborne run in the lookback. An honest empty is a 200 with a
      // notice, not a 404: the aircraft exists, it just has no flight to draw.
      if (segment == null) {
        return Response.json({
          rows: [],
          truncated: false,
          notice: `No airborne State Vectors on record for ${body.icao24} in the last 24 hours.`,
        });
      }
      result = await queryTrajectory({
        icao24: body.icao24,
        from: segment.from,
        to: segment.to,
        limit: body.limit,
      });
    } else {
      result = await queryTrajectory({
        icao24: body.icao24,
        from: body.from!,
        to: body.to!,
        limit: body.limit,
      });
    }
  } catch (error) {
    // Malformed addresses and contradictory intervals surface as RangeError
    // from the query layer. That is a bad request, not a server fault.
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  const { vectors, truncated } = result;

  // The window actually read, always echoed back. In segment mode it is the
  // only place the caller can learn it — and it is what the events fetch keys
  // off, so both views describe the same interval by construction.
  // The sentence is composed here rather than in the component because the
  // phrasing and the cause enum must never drift apart, and `@repo/ui` does
  // not depend on `@repo/db` — so the honest wording travels as a string
  // instead of as logic mirrored across the OpenUI boundary.
  const window = segment
    ? {
        resolvedFrom: segment.from,
        resolvedTo: segment.to,
        startCause: segment.startCause,
        endCause: segment.endCause,
        boundaryNote: describeFlightSegment(segment),
      }
    : { resolvedFrom: body.from!, resolvedTo: body.to! };

  // `rows` rather than `vectors` so the component can use the shared useQuery
  // hook. `notice` is the same honest-empty channel the Livemap uses: a path
  // that stops early must say why, or it reads as an aircraft that vanished.
  if (truncated) {
    return Response.json({
      rows: vectors,
      truncated,
      ...window,
      notice: `Showing the first ${vectors.length.toLocaleString()} State Vectors of a longer interval. Narrow the interval to see the rest.`,
    });
  }

  if (vectors.length === 0) {
    return Response.json({
      rows: vectors,
      truncated,
      ...window,
      notice: `No State Vectors recorded for ${body.icao24} between ${window.resolvedFrom} and ${window.resolvedTo}.`,
    });
  }

  return Response.json({ rows: vectors, truncated, ...window });
}
