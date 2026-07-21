import { queryFlightsTimeline } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the TrendChart (and timeline-backed Tables):
 * flight volume over time from the flight_counts_daily derived table.
 * `limit` exists so a Table pointed here stays a sample instead of 900 rows.
 */
const bodySchema = z.object({
  granularity: z.enum(["day", "month"]).default("day"),
  limit: z.number().int().min(1).max(2000).default(2000),
});

export async function POST(request: Request) {
  // An aborted or empty request body must 400, not throw before validation.
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  const rows = await queryFlightsTimeline(parsed.data);
  return Response.json({ rows });
}
