import { queryLivePlanes } from "@repo/db";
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
  sinceSeconds: z.number().int().min(60).max(3600).default(120),
  limit: z.number().int().min(1).max(100).optional(),
});

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json(
      { error: z.prettifyError(parsed.error) },
      { status: 400 },
    );
  }

  const { bbox, sinceSeconds, limit } = parsed.data;
  const rows = await queryLivePlanes({
    bbox: bbox ?? undefined,
    sinceSeconds,
  });

  // `limit` is a Table concern — the map wants every aircraft in the box.
  return Response.json({ rows: limit ? rows.slice(0, limit) : rows });
}
