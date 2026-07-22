/**
 * Centripetal Catmull-Rom over a flown path.
 *
 * State Vectors arrive ~23 s apart, which at jet speed is 5-6 km of unobserved
 * path per segment. Joining them with straight lines renders a curved flight as
 * a polygon — the angularity is an artefact of the sampling cadence, not
 * something the aircraft did.
 *
 * This is still interpolation, and so was the straight line: a segment between
 * two vectors is already an assertion about where the aircraft was in between.
 * What changes here is *which* interpolant, not whether there is one. The
 * curve is constrained to pass exactly through every observed vector, so no
 * measured position is ever moved — only the gaps are filled differently. That
 * is what keeps a detected `sharp_turn` looking sharp: the curve still has to
 * hit the vertices the turn is made of.
 *
 * Centripetal (alpha = 0.5) rather than uniform or chordal: it is the
 * parameterisation that provably cannot form cusps or self-intersecting loops
 * when points bunch up, which they do here every time an aircraft slows or
 * orbits. A uniform Catmull-Rom overshoots on exactly the tight turns this
 * component exists to show.
 *
 * Coordinates are treated as planar degrees. Over a single flight's extent the
 * lon/lat distortion is far below a line width, and the existing playback code
 * already interpolates this way.
 */

/** Anything positionable. Structural, so `PathPoint` satisfies it directly. */
export interface LonLat {
  lon: number;
  lat: number;
}

/** A positionable point that also knows when it was observed (epoch seconds). */
export interface TimedLonLat extends LonLat {
  ts: number;
}

/** 0.5 = centripetal. 0 would be uniform, 1 chordal; both overshoot here. */
const ALPHA = 0.5;

/**
 * How finely each segment is tessellated for drawing.
 *
 * Twelve is past the point where more subdivisions are visible at any zoom this
 * component reaches. Long paths drop to four to keep the LineString from
 * growing without bound — a 2,000-vector path would otherwise emit 24,000
 * coordinates, and at that density the segments are short enough that the
 * curvature is carried by the data anyway.
 */
function samplesPerSegment(pointCount: number): number {
  return pointCount > 400 ? 4 : 12;
}

function knot(previous: number, a: LonLat, b: LonLat): number {
  const distance = Math.hypot(b.lon - a.lon, b.lat - a.lat);
  return previous + Math.pow(distance, ALPHA);
}

/**
 * The point at `u` (0..1) along the segment `p1`→`p2`, shaped by its
 * neighbours. Barry-Goldman evaluation, which is the form that takes the knot
 * spacing directly and so stays correct for a non-uniform parameterisation.
 */
function segmentPoint(
  p0: LonLat,
  p1: LonLat,
  p2: LonLat,
  p3: LonLat,
  u: number,
): LonLat {
  const t0 = 0;
  const t1 = knot(t0, p0, p1);
  const t2 = knot(t1, p1, p2);
  const t3 = knot(t2, p2, p3);

  // Coincident neighbours collapse a knot interval and would divide by zero.
  // Duplicate vectors are real — an aircraft sitting still still reports — so
  // this degrades to the straight segment rather than producing NaN, which
  // would silently erase the path.
  if (t1 === t0 || t2 === t1 || t3 === t2) {
    return { lon: p1.lon + (p2.lon - p1.lon) * u, lat: p1.lat + (p2.lat - p1.lat) * u };
  }

  const t = t1 + u * (t2 - t1);

  const a1 = blend(p0, p1, (t1 - t) / (t1 - t0), (t - t0) / (t1 - t0));
  const a2 = blend(p1, p2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1));
  const a3 = blend(p2, p3, (t3 - t) / (t3 - t2), (t - t2) / (t3 - t2));
  const b1 = blend(a1, a2, (t2 - t) / (t2 - t0), (t - t0) / (t2 - t0));
  const b2 = blend(a2, a3, (t3 - t) / (t3 - t1), (t - t1) / (t3 - t1));
  return blend(b1, b2, (t2 - t) / (t2 - t1), (t - t1) / (t2 - t1));
}

function blend(a: LonLat, b: LonLat, wa: number, wb: number): LonLat {
  return { lon: a.lon * wa + b.lon * wb, lat: a.lat * wa + b.lat * wb };
}

/**
 * The neighbours of segment `index`, reflecting at the ends.
 *
 * The first and last segments have no outer neighbour. Reflecting (`2*p1 - p2`)
 * rather than duplicating the endpoint keeps the knot spacing non-zero, so the
 * curve leaves the first vector along the direction the data implies instead of
 * degenerating into the straight-line fallback above.
 */
function neighbours(path: readonly LonLat[], index: number): [LonLat, LonLat, LonLat, LonLat] {
  const p1 = path[index]!;
  const p2 = path[index + 1]!;
  const p0 = path[index - 1] ?? reflect(p1, p2);
  const p3 = path[index + 2] ?? reflect(p2, p1);
  return [p0, p1, p2, p3];
}

function reflect(anchor: LonLat, other: LonLat): LonLat {
  return { lon: 2 * anchor.lon - other.lon, lat: 2 * anchor.lat - other.lat };
}

/**
 * The point at `u` (0..1) along the segment starting at `index`.
 *
 * Exported so the marker can be placed on the very curve that is drawn: both
 * call this with the same `index` and `u`, which is what guarantees the
 * aircraft cannot drift off its own path.
 */
export function curvePointAt(path: readonly LonLat[], index: number, u: number): LonLat {
  const [p0, p1, p2, p3] = neighbours(path, index);
  return segmentPoint(p0, p1, p2, p3, u);
}

/**
 * The whole path as drawable `[lon, lat]` pairs.
 *
 * Every observed vector appears exactly once and unmodified — the tessellation
 * only adds points between them.
 */
export function curveCoordinates(path: readonly LonLat[]): [number, number][] {
  if (path.length < 3) return path.map((p) => [p.lon, p.lat]);

  const steps = samplesPerSegment(path.length);
  const coordinates: [number, number][] = [];

  for (let index = 0; index < path.length - 1; index += 1) {
    const [p0, p1, p2, p3] = neighbours(path, index);
    // `u < steps` rather than `<= steps`: the segment's end point is the next
    // segment's start, and emitting both would duplicate every vector.
    for (let step = 0; step < steps; step += 1) {
      const { lon, lat } = segmentPoint(p0, p1, p2, p3, step / steps);
      coordinates.push([lon, lat]);
    }
  }

  const last = path[path.length - 1]!;
  coordinates.push([last.lon, last.lat]);
  return coordinates;
}

/**
 * The drawn curve sliced to `[from, to]` in State-Vector time.
 *
 * Walks the exact same segments and steps as `curveCoordinates` and keeps only
 * the tessellated points whose (linearly interpolated) timestamp lands inside
 * the span. A highlighted sub-path is therefore a *subset* of the very curve
 * that is drawn — never a fresh spline over the sliced vectors, whose reflected
 * endpoints would part from the line it is meant to trace. This is the same
 * no-drift guarantee the replay marker has, applied to an Event's evidence: the
 * arc that lights up is provably the arc the path is made of.
 *
 * `from`/`to` are clamped by construction, not by argument: an Event whose true
 * interval starts before the drawn path (see `queryFlightEvents` overlap
 * semantics) simply has no tessellated point earlier than the first vector, so
 * the slice begins where the path does.
 */
export function curveSpanCoordinates(
  path: readonly TimedLonLat[],
  from: number,
  to: number,
): [number, number][] {
  if (path.length < 2) {
    const only = path[0];
    return only && only.ts >= from && only.ts <= to ? [[only.lon, only.lat]] : [];
  }

  const steps = samplesPerSegment(path.length);
  const coordinates: [number, number][] = [];

  for (let index = 0; index < path.length - 1; index += 1) {
    const [p0, p1, p2, p3] = neighbours(path, index);
    // p1/p2 are the observed endpoints of this segment and carry `ts`; the
    // reflected neighbours never do, and segmentPoint only reads lon/lat.
    const t1 = (p1 as TimedLonLat).ts;
    const t2 = (p2 as TimedLonLat).ts;
    for (let step = 0; step < steps; step += 1) {
      const u = step / steps;
      const ts = t1 + (t2 - t1) * u;
      if (ts < from || ts > to) continue;
      const { lon, lat } = segmentPoint(p0, p1, p2, p3, u);
      coordinates.push([lon, lat]);
    }
  }

  const last = path[path.length - 1]!;
  if (last.ts >= from && last.ts <= to) coordinates.push([last.lon, last.lat]);
  return coordinates;
}
