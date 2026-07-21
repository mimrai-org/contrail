import { queryDeadRoutes } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for dead-route Tables: routes that flew in 2019 and not
 * once in 2021-H1. The Table component posts only { limit }; the volume floor
 * stays server-side so every consumer describes the same population.
 */
const bodySchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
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

  const rows = await queryDeadRoutes(parsed.data);
  return Response.json({ rows });
}
