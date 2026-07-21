import { queryRouteMonths } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the Routemap's month/timeline modes: the busiest
 * routes, each with a dense month-by-month flight count, so scrubbing the
 * COVID era happens client-side without refetching.
 */
const bodySchema = z.object({
  limit: z.number().int().min(1).max(500).default(300),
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

  const rows = await queryRouteMonths(parsed.data);
  return Response.json({ rows });
}
