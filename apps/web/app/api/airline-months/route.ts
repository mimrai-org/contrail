import { queryAirlineMonths } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the AirlineTrends chart: monthly volume per airline
 * (three-letter callsign prefix), densified onto a shared month axis.
 */
const bodySchema = z.object({
  top: z.number().int().min(1).max(8).default(5),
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

  const rows = await queryAirlineMonths(parsed.data);
  return Response.json({ rows });
}
