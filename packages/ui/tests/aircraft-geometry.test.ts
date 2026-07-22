import { describe, expect, test } from "bun:test";
import { aircraftMesh } from "@repo/ui/openui/aircraft-geometry";
import type { KinematicClass } from "@repo/ui/openui/kinematic-class";

const CLASSES: KinematicClass[] = ["jetlike", "midrange", "lightlike"];

/** Every third number of `positions`, starting at `axis` (0=X, 1=Y, 2=Z). */
function axisValues(positions: readonly number[], axis: 0 | 1 | 2): number[] {
  const out: number[] = [];
  for (let i = axis; i < positions.length; i += 3) out.push(positions[i]!);
  return out;
}

describe("every mesh is well-formed triangle soup", () => {
  for (const kind of CLASSES) {
    test(`${kind}: positions and normals are whole triangles and agree`, () => {
      const { positions, normals } = aircraftMesh(kind);
      expect(positions.length).toBeGreaterThan(0);
      expect(positions.length % 9).toBe(0);
      expect(normals.length).toBe(positions.length);
    });

    test(`${kind}: no NaN survives into the buffer`, () => {
      // A single NaN blanks the whole draw call, so this is the difference
      // between one invisible face and an invisible aircraft.
      const { positions, normals } = aircraftMesh(kind);
      expect(positions.every(Number.isFinite)).toBe(true);
      expect(normals.every(Number.isFinite)).toBe(true);
    });

    test(`${kind}: every normal is a unit vector`, () => {
      const { normals } = aircraftMesh(kind);
      for (let i = 0; i < normals.length; i += 3) {
        expect(Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!)).toBeCloseTo(1, 6);
      }
    });
  }
});

describe("the nose points +Y, matching the sprite's north-at-0 contract", () => {
  for (const kind of CLASSES) {
    test(`${kind}: the furthest point along +Y is on the centreline`, () => {
      // plane-icon.ts states the silhouette points north at 0 so a bearing can
      // drive rotation with no offset. If the mesh disagreed, the sprite
      // fallback would visibly spin the aircraft on swap.
      const { positions } = aircraftMesh(kind);
      const ys = axisValues(positions, 1);
      const maxY = Math.max(...ys);
      const noseX: number[] = [];
      for (let i = 0; i < positions.length; i += 3) {
        if (Math.abs(positions[i + 1]! - maxY) < 1e-9) noseX.push(positions[i]!);
      }
      expect(noseX.length).toBeGreaterThan(0);
      for (const x of noseX) expect(Math.abs(x)).toBeCloseTo(0, 6);
    });

    test(`${kind}: the body is longer forward-aft than the nose is wide`, () => {
      const { positions, length } = aircraftMesh(kind);
      const ys = axisValues(positions, 1);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(length, 6);
    });
  }
});

describe("meshes are symmetric about the centreline", () => {
  for (const kind of CLASSES) {
    test(`${kind}: the wings reach equally far port and starboard`, () => {
      const { positions, span } = aircraftMesh(kind);
      const xs = axisValues(positions, 0);
      expect(Math.max(...xs)).toBeCloseTo(span / 2, 6);
      expect(Math.min(...xs)).toBeCloseTo(-span / 2, 6);
    });
  }
});

describe("the classes are distinguishable by proportion, at true scale", () => {
  test("they are ordered in size, and sized like real aircraft", () => {
    // True metres is the whole reason the camera moved in (ADR-0010): a
    // 38 m aircraft framed at 220 m, not a 300 m one framed at 1.8 km.
    expect(aircraftMesh("jetlike").length).toBeGreaterThan(aircraftMesh("midrange").length);
    expect(aircraftMesh("midrange").length).toBeGreaterThan(aircraftMesh("lightlike").length);
    expect(aircraftMesh("lightlike").length).toBeLessThan(12);
    expect(aircraftMesh("jetlike").length).toBeGreaterThan(30);
  });

  test("only the jetlike wing is meaningfully swept", () => {
    // Sweep is the strongest jet cue that survives at chase distance, so it
    // has to actually differ between the classes rather than being nominal.
    // Measured at the wingtip, which is the only thing that reaches span/2:
    // where its leading edge sits along the body, as a fraction of length.
    const tipLeadingEdge = (kind: KinematicClass) => {
      const { positions, span } = aircraftMesh(kind);
      const xs = axisValues(positions, 0);
      const ys = axisValues(positions, 1);
      let tipMaxY = -Infinity;
      for (let i = 0; i < xs.length; i += 1) {
        if (Math.abs(xs[i]! - span / 2) < 1e-9) tipMaxY = Math.max(tipMaxY, ys[i]!);
      }
      return tipMaxY / aircraftMesh(kind).length;
    };
    // Swept far enough that the tip's leading edge falls behind the aircraft's
    // own mid-point; the light aircraft's stays well forward of it.
    expect(tipLeadingEdge("jetlike")).toBeLessThan(0);
    expect(tipLeadingEdge("lightlike")).toBeGreaterThan(0.15);
    expect(tipLeadingEdge("jetlike")).toBeLessThan(tipLeadingEdge("midrange"));
  });

  test("light aircraft wear their wing high, jets low", () => {
    const wingZ = (kind: KinematicClass) => {
      const { positions, span } = aircraftMesh(kind);
      const xs = axisValues(positions, 0);
      const zs = axisValues(positions, 2);
      const tip = span / 2;
      const atTip = zs.filter((_, i) => Math.abs(xs[i]! - tip) < 1e-9);
      return atTip.reduce((a, b) => a + b, 0) / atTip.length;
    };
    expect(wingZ("lightlike")).toBeGreaterThan(0);
    expect(wingZ("jetlike")).toBeLessThan(0);
  });
});

describe("the mesh stays cheap enough to draw every frame", () => {
  for (const kind of CLASSES) {
    test(`${kind}: under 300 triangles`, () => {
      expect(aircraftMesh(kind).positions.length / 9).toBeLessThan(300);
    });
  }
});

test("the mesh for a class is shared, not rebuilt per call", () => {
  expect(aircraftMesh("jetlike")).toBe(aircraftMesh("jetlike"));
});
