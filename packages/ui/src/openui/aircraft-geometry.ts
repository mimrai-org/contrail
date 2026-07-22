/**
 * The three aircraft meshes, as plain vertex arrays.
 *
 * No three.js here on purpose. ADR-0010 confines three to a single adapter
 * behind a dynamic import, which only works if the geometry itself is ordinary
 * data — and data is assertable in `bun test` with no GL context, which a
 * `THREE.BufferGeometry` is not. The shapes' proportions, the nose convention
 * and the symmetry are all properties worth pinning, and this is what makes
 * pinning them cost nothing.
 *
 * **Frame**: +X starboard, +Y nose, +Z up. Metres, true scale — a `jetlike`
 * aircraft really is 38 m long, because ADR-0008 committed the whole cinematic
 * view to one honest vertical ruler and ADR-0010 moved the camera in rather
 * than inflating the aircraft.
 *
 * **The nose points +Y, which is north at bearing 0.** That is the same
 * contract `plane-icon.ts` states for the sprite ("points north at 0° so
 * `icon-rotate` can take a bearing directly"). The two must agree, because the
 * sprite is the live fallback and a mismatched convention would visibly spin
 * the aircraft the instant the mesh dropped out. A test asserts it.
 *
 * **Non-indexed, with per-face normals.** Flat shading is what makes an
 * untextured low-poly hull read as a solid object rather than a smooth blob,
 * and flat shading cannot share vertices between faces — each triangle needs
 * its own normal. So the cost of an index buffer would buy nothing here.
 */

import type { KinematicClass } from "@repo/ui/openui/kinematic-class";

/** Triangle soup: `positions` and `normals` are both 9 numbers per triangle. */
export interface AircraftMesh {
  positions: number[];
  normals: number[];
  /** Nose-to-tail extent in metres — what the camera framing is tuned against. */
  length: number;
  /** Wingtip to wingtip, metres. */
  span: number;
}

/**
 * The proportions that distinguish the three classes.
 *
 * Proportion, not detail: at the chase distance ADR-0010 settles on, what
 * separates a jet from a light aircraft is fuselage slenderness, wing sweep and
 * where the wing sits on the body. Rivets would be invisible and rotor-level
 * detail would cost frames.
 */
interface AircraftSpec {
  /** Nose-to-tail, metres. */
  length: number;
  /** Wingtip to wingtip, metres. */
  span: number;
  /** Widest fuselage radius, metres. */
  radius: number;
  /** Fore/aft position of the wing root's leading edge, as a fraction of length
   *  measured back from the nose. */
  wingAt: number;
  /** Wing chord at the root and at the tip, metres. */
  rootChord: number;
  tipChord: number;
  /** How far back the tip's leading edge sits behind the root's, metres. Sweep
   *  is the single most jet-like cue in a silhouette. */
  sweep: number;
  /** Wing height relative to the fuselage centreline, in radii. Negative is a
   *  low wing (airliners), positive a high wing (most light aircraft). */
  wingZ: number;
  /** Tailplane span and chord, metres. */
  tailSpan: number;
  tailChord: number;
  /** Vertical fin height above the centreline and its chord, metres. */
  finHeight: number;
  finChord: number;
}

/**
 * Dimensions are in the neighbourhood of a real 737 / ATR-72 / Cessna 172, but
 * they are *archetypes of a kinematic class*, not those aircraft. Nothing here
 * claims a type — see ADR-0010, and the `-like` suffix that carries the hedge.
 */
const SPECS: Record<KinematicClass, AircraftSpec> = {
  jetlike: {
    length: 38,
    span: 34,
    radius: 1.9,
    wingAt: 0.42,
    rootChord: 7,
    tipChord: 2.2,
    sweep: 9,
    wingZ: -0.7,
    tailSpan: 13,
    tailChord: 3.2,
    finHeight: 7,
    finChord: 5.5,
  },
  midrange: {
    length: 27,
    span: 27,
    radius: 1.4,
    wingAt: 0.33,
    rootChord: 3.2,
    tipChord: 1.8,
    sweep: 0.6,
    wingZ: 0.9,
    tailSpan: 9,
    tailChord: 2.4,
    finHeight: 5.2,
    finChord: 3.6,
  },
  lightlike: {
    length: 8.3,
    span: 11,
    radius: 0.62,
    wingAt: 0.24,
    rootChord: 1.6,
    tipChord: 1.3,
    sweep: 0.15,
    wingZ: 1.05,
    tailSpan: 3.4,
    tailChord: 1,
    finHeight: 1.6,
    finChord: 1.3,
  },
};

/** How many sides the fuselage prism has. Six reads as round in silhouette and
 *  keeps the whole aircraft comfortably under 200 triangles. */
const FUSELAGE_SIDES = 6;

type Vec3 = [number, number, number];

/** Accumulates triangles and their flat normals. */
class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];

  triangle(a: Vec3, b: Vec3, c: Vec3): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    // A degenerate triangle (a collapsed wing tip, a zero-radius ring) has no
    // normal. Dropping it is better than emitting NaN, which would blank the
    // whole draw call rather than one invisible face.
    if (len === 0) return;
    nx /= len;
    ny /= len;
    nz /= len;
    this.positions.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i += 1) this.normals.push(nx, ny, nz);
  }

  /** A quad as two triangles, wound consistently with `triangle`. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }
}

/**
 * A thin slab from a four-point planform.
 *
 * Wings, tailplanes and fins are all the same shape — a flat quadrilateral with
 * a little thickness — differing only in which plane they live in. `place` maps
 * a planform point (`u` spanwise, `v` fore/aft) plus a thickness offset into the
 * aircraft frame, so one routine builds all of them.
 */
function slab(
  builder: MeshBuilder,
  corners: readonly [number, number][],
  thickness: number,
  place: (u: number, v: number, offset: number) => Vec3,
): void {
  const half = thickness / 2;
  const top = corners.map(([u, v]) => place(u, v, half)) as [Vec3, Vec3, Vec3, Vec3];
  const bottom = corners.map(([u, v]) => place(u, v, -half)) as [Vec3, Vec3, Vec3, Vec3];

  builder.quad(top[0], top[1], top[2], top[3]);
  builder.quad(bottom[3], bottom[2], bottom[1], bottom[0]);
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    builder.quad(top[i]!, bottom[i]!, bottom[j]!, top[j]!);
  }
}

/**
 * Fuselage radius at `t`, the fraction of the length back from the nose.
 *
 * A pointed nose, a constant-section middle and a tail that tapers without
 * quite closing — the profile that reads as an aircraft body rather than as a
 * cigar or a cone.
 */
function fuselageRadius(t: number, radius: number): number {
  if (t < 0.14) return radius * Math.sqrt(t / 0.14);
  if (t > 0.68) return radius * (1 - 0.72 * ((t - 0.68) / 0.32));
  return radius;
}

function buildFuselage(builder: MeshBuilder, spec: AircraftSpec): void {
  const RINGS = 9;
  const y = (t: number) => spec.length * (0.5 - t); // +Y is the nose
  const ring = (t: number): Vec3[] => {
    const r = fuselageRadius(t, spec.radius);
    return Array.from({ length: FUSELAGE_SIDES }, (_, i) => {
      const angle = (i / FUSELAGE_SIDES) * Math.PI * 2;
      return [Math.sin(angle) * r, y(t), Math.cos(angle) * r] as Vec3;
    });
  };

  let previous = ring(0);
  const nose: Vec3 = [0, y(0), 0];
  for (let i = 0; i < FUSELAGE_SIDES; i += 1) {
    builder.triangle(nose, previous[(i + 1) % FUSELAGE_SIDES]!, previous[i]!);
  }

  for (let r = 1; r <= RINGS; r += 1) {
    const current = ring(r / RINGS);
    for (let i = 0; i < FUSELAGE_SIDES; i += 1) {
      const j = (i + 1) % FUSELAGE_SIDES;
      builder.quad(previous[i]!, current[i]!, current[j]!, previous[j]!);
    }
    previous = current;
  }

  const tail: Vec3 = [0, y(1), 0];
  for (let i = 0; i < FUSELAGE_SIDES; i += 1) {
    builder.triangle(tail, previous[i]!, previous[(i + 1) % FUSELAGE_SIDES]!);
  }
}

/** Both wings, or both tailplanes: a mirrored pair of horizontal slabs. */
function buildHorizontalPair(
  builder: MeshBuilder,
  {
    span,
    rootChord,
    tipChord,
    sweep,
    leadingY,
    z,
    thickness,
  }: {
    span: number;
    rootChord: number;
    tipChord: number;
    sweep: number;
    /** Y of the root leading edge. */
    leadingY: number;
    z: number;
    thickness: number;
  },
): void {
  const half = span / 2;
  const tipLeading = leadingY - sweep;
  const corners: [number, number][] = [
    [0, leadingY],
    [half, tipLeading],
    [half, tipLeading - tipChord],
    [0, leadingY - rootChord],
  ];

  for (const side of [1, -1]) {
    slab(builder, corners, thickness, (u, v, offset) => [u * side, v, z + offset]);
  }
}

function buildFin(builder: MeshBuilder, spec: AircraftSpec): void {
  const leadingY = -spec.length * 0.5 + spec.finChord * 1.15;
  const corners: [number, number][] = [
    [0, leadingY],
    [spec.finHeight, leadingY - spec.finChord * 0.75],
    [spec.finHeight, leadingY - spec.finChord],
    [0, leadingY - spec.finChord * 1.15],
  ];
  // The fin's planform lives in the YZ plane, so `u` is height and the
  // thickness offset goes into X.
  slab(builder, corners, spec.radius * 0.35, (u, v, offset) => [offset, v, u + spec.radius * 0.4]);
}

function build(spec: AircraftSpec): AircraftMesh {
  const builder = new MeshBuilder();
  buildFuselage(builder, spec);

  const wingLeading = spec.length * (0.5 - spec.wingAt);
  buildHorizontalPair(builder, {
    span: spec.span,
    rootChord: spec.rootChord,
    tipChord: spec.tipChord,
    sweep: spec.sweep,
    leadingY: wingLeading,
    z: spec.radius * spec.wingZ,
    thickness: Math.max(spec.rootChord * 0.09, 0.08),
  });

  buildHorizontalPair(builder, {
    span: spec.tailSpan,
    rootChord: spec.tailChord,
    tipChord: spec.tailChord * 0.6,
    sweep: spec.tailChord * 0.5,
    leadingY: -spec.length * 0.5 + spec.tailChord * 1.5,
    z: spec.radius * 0.25,
    thickness: Math.max(spec.tailChord * 0.09, 0.06),
  });

  buildFin(builder, spec);

  return {
    positions: builder.positions,
    normals: builder.normals,
    length: spec.length,
    span: spec.span,
  };
}

/** Built once per class at module load — three small meshes, never mutated. */
const MESHES: Record<KinematicClass, AircraftMesh> = {
  jetlike: build(SPECS.jetlike),
  midrange: build(SPECS.midrange),
  lightlike: build(SPECS.lightlike),
};

/** The mesh for a Kinematic Class. Shared, so callers must not mutate it. */
export function aircraftMesh(kinematicClass: KinematicClass): AircraftMesh {
  return MESHES[kinematicClass];
}
