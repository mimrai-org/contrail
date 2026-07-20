import { queryTopRoutes } from "@repo/db";
import { z } from "zod";

/** The render payload for the Routemap and for route-backed Tables. */
const bodySchema = z.object({
  limit: z.number().int().min(1).max(1000).default(300),
  includeLocalFlights: z.boolean().default(false),
});

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  const rows = await queryTopRoutes(parsed.data);
  return Response.json({ rows });
}
