import { queryFlightSwarm } from "@repo/db";
import { z } from "zod";

/**
 * The render payload for the FlightSwarm replay: one row per requested day,
 * each carrying its flights as compact [t0, t1, o_lon, o_lat, d_lon, d_lat]
 * tuples. Two dates side by side is the EUROCONTROL-style comparison
 * (a 2019 weekday vs its 2020 counterpart); the days load in parallel.
 */
const bodySchema = z.object({
  dates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .min(1)
    .max(2),
  // Nullish, not optional: components send `bbox: null` for "whole world".
  bbox: z.array(z.number()).length(4).nullish(),
  limit: z.number().int().min(1000).max(100000).default(60000),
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

  const { dates, bbox, limit } = parsed.data;
  const rows = await Promise.all(
    dates.map((date) =>
      queryFlightSwarm({
        date,
        limit,
        ...(bbox
          ? {
              bbox: {
                latMin: bbox[0] ?? 0,
                latMax: bbox[1] ?? 0,
                lonMin: bbox[2] ?? 0,
                lonMax: bbox[3] ?? 0,
              },
            }
          : {}),
      }),
    ),
  );
  return Response.json({ rows });
}
