import { EVENT_KINDS, queryFlightEvents } from "@repo/db";
import { z } from "zod";

/**
 * The Events that annotate a Trajectory: one aircraft, one interval.
 *
 * Same required-interval rule as `/api/trajectory`, and for the same reason —
 * these markers must land on a path drawn over exactly this interval, so the
 * two reads take exactly the same `icao24`/`from`/`to`. A default here would
 * let the markers and the path describe different spans of time while looking
 * perfectly consistent on screen.
 *
 * Not the ranking endpoint (ticket 10). No percentiles are computed or
 * implied: these rows are Events, not Anomalies.
 */
const bodySchema = z.object({
  icao24: z.string(),
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  kind: z.enum(EVENT_KINDS).nullish(),
});

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  let rows;
  try {
    rows = await queryFlightEvents(parsed.data);
  } catch (error) {
    // Malformed addresses and contradictory intervals surface as RangeError
    // from the query layer. That is a bad request, not a server fault.
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  // No `notice` on an empty result. An uneventful flight is the common case,
  // not a failed query — a Trajectory with no markers is the honest picture of
  // an aircraft that simply flew straight, and saying "nothing found" over it
  // would read as a malfunction.
  return Response.json({ rows });
}
