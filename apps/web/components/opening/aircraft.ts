import type { Mesh, Vec3 } from "./engine";

/**
 * Procedural twin-engine widebody, built by lofting closed sections. No model
 * files: the ASCII ramp quantises away surface detail anyway, so all that
 * matters is an honest silhouette — nose droop, swept wings with dihedral,
 * underslung nacelles, raked tail.
 *
 * Model space: nose towards -Z, tail +Z, +Y up, +X starboard. ~11 units long.
 */

type Pt = [number, number, number];
type Section = Pt[];

function loft(tris: number[], sections: Section[], closeLoop = true) {
  for (let s = 0; s < sections.length - 1; s++) {
    const a = sections[s];
    const b = sections[s + 1];
    if (!a || !b) continue;
    const n = a.length;
    const last = closeLoop ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % n;
      const ai = a[i], aj = a[j], bi = b[i], bj = b[j];
      if (!ai || !aj || !bi || !bj) continue;
      tris.push(...ai, ...bi, ...bj);
      tris.push(...ai, ...bj, ...aj);
    }
  }
}

function cap(tris: number[], section: Section) {
  let cx = 0, cy = 0, cz = 0;
  for (const [x, y, z] of section) { cx += x; cy += y; cz += z; }
  cx /= section.length; cy /= section.length; cz /= section.length;
  for (let i = 0; i < section.length; i++) {
    const a = section[i];
    const b = section[(i + 1) % section.length];
    if (!a || !b) continue;
    tris.push(cx, cy, cz, ...a, ...b);
  }
}

function ring(z: number, r: number, yCenter: number, segments: number): Section {
  const pts: Section = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([Math.cos(a) * r, yCenter + Math.sin(a) * r, z]);
  }
  return pts;
}

/** Closed six-point airfoil loop for wings and stabilisers. */
function airfoil(x: number, le: number, te: number, y: number, th: number): Section {
  const c = te - le;
  return [
    [x, y, le],
    [x, y + th * 0.5, le + c * 0.3],
    [x, y + th * 0.15, te],
    [x, y - th * 0.15, te],
    [x, y - th * 0.5, le + c * 0.3],
    [x, y - th * 0.2, le + c * 0.04],
  ];
}

/** Same loop but thickness runs along X — used for the vertical fin. */
function finFoil(y: number, le: number, te: number, th: number): Section {
  const c = te - le;
  return [
    [0, y, le],
    [th * 0.5, y, le + c * 0.3],
    [th * 0.15, y, te],
    [-th * 0.15, y, te],
    [-th * 0.5, y, le + c * 0.3],
    [-th * 0.2, y, le + c * 0.04],
  ];
}

export function buildAircraft(): Mesh {
  const tris: number[] = [];

  // Fuselage: lathe of (z, radius, centreline-y) stations; tail sweeps upward.
  const SEGMENTS = 14;
  const stations: [number, number, number][] = [
    [-5.4, 0.03, -0.06],
    [-5.05, 0.2, -0.03],
    [-4.6, 0.34, 0],
    [-3.9, 0.46, 0],
    [-3.1, 0.52, 0],
    [-1.4, 0.54, 0],
    [1.4, 0.54, 0],
    [2.6, 0.51, 0],
    [3.6, 0.43, 0.07],
    [4.4, 0.31, 0.18],
    [5.1, 0.18, 0.32],
    [5.65, 0.05, 0.44],
  ];
  const rings = stations.map(([z, r, y]) => ring(z, r, y, SEGMENTS));
  loft(tris, rings);
  const nose = rings.at(0);
  const tailCone = rings.at(-1);
  if (nose) cap(tris, nose);
  if (tailCone) cap(tris, tailCone);

  for (const s of [1, -1]) {
    // Main wing: root → yehudi kink → tip, strong sweep and dihedral.
    const wingTip = airfoil(s * 4.7, 2.35, 3.0, 0.55, 0.035);
    loft(tris, [
      airfoil(s * 0.45, -0.5, 1.85, -0.3, 0.18),
      airfoil(s * 1.8, 0.3, 1.95, -0.13, 0.11),
      wingTip,
    ]);
    cap(tris, wingTip);

    // Blended winglet rising off the tip.
    loft(tris, [
      airfoil(s * 4.7, 2.42, 3.0, 0.55, 0.035),
      airfoil(s * 5.0, 2.78, 3.05, 1.2, 0.02),
    ]);

    // Horizontal stabiliser.
    const stabTip = airfoil(s * 1.8, 5.25, 5.75, 0.52, 0.03);
    loft(tris, [airfoil(s * 0.12, 4.5, 5.5, 0.32, 0.09), stabTip]);
    cap(tris, stabTip);

    // Engine nacelle under the inner wing, slightly ahead of the leading edge.
    const NR = 10;
    const nx = s * 1.65;
    const inlet = ring(-0.75, 0.3, 0, NR).map(([x, y, z]): Pt => [x + nx, y - 0.66, z]);
    const exhaust = ring(0.55, 0.24, 0.02, NR).map(([x, y, z]): Pt => [x + nx, y - 0.66, z]);
    loft(tris, [inlet, exhaust]);
    cap(tris, inlet);
    cap(tris, exhaust);

    // Pylon: thin box joining nacelle top to wing underside.
    const pyl = (dz: number): Section => [
      [nx - 0.07, -0.42, dz],
      [nx + 0.07, -0.42, dz],
      [nx + 0.07, -0.16, dz + 0.25],
      [nx - 0.07, -0.16, dz + 0.25],
    ];
    loft(tris, [pyl(-0.35), pyl(0.35)]);
  }

  // Vertical fin with a raked leading edge.
  const finTip = finFoil(1.95, 5.3, 5.8, 0.04);
  loft(tris, [
    finFoil(0.45, 4.15, 5.65, 0.16),
    finFoil(1.1, 4.75, 5.72, 0.1),
    finTip,
  ]);
  cap(tris, finTip);

  return {
    positions: new Float32Array(tris),
    triCount: tris.length / 9,
  };
}

/** Emitter points (model space) for strobes and the takeoff contrail. */
export const EMITTERS: { engines: Vec3[]; wingtips: Vec3[] } = {
  engines: [
    { x: 1.65, y: -0.66, z: 0.6 },
    { x: -1.65, y: -0.66, z: 0.6 },
  ],
  wingtips: [
    { x: 4.85, y: 0.85, z: 3.0 },
    { x: -4.85, y: 0.85, z: 3.0 },
  ],
};
