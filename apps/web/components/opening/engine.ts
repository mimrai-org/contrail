/**
 * Software ASCII renderer: projects raw triangles onto a character grid with a
 * per-cell z-buffer, then maps luminance to a glyph ramp. No WebGL, no three —
 * the whole point of the concept is that the "3D" is text.
 */

export interface Mesh {
  /** xyz per vertex, three vertices per triangle (soup, no indices). */
  positions: Float32Array;
  triCount: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Framebuffer {
  /** Grid size in character cells. */
  w: number;
  h: number;
  /** Physical size of one cell in CSS px (cellH / cellW ≈ glyph aspect). */
  cellW: number;
  cellH: number;
  lum: Float32Array;
  depth: Float32Array;
}

export function createFramebuffer(
  w: number,
  h: number,
  cellW: number,
  cellH: number,
): Framebuffer {
  return {
    w,
    h,
    cellW,
    cellH,
    lum: new Float32Array(w * h),
    depth: new Float32Array(w * h),
  };
}

export function clearFramebuffer(fb: Framebuffer) {
  fb.lum.fill(0);
  fb.depth.fill(Infinity);
}

export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number,
];

export function rotationMatrix(yaw: number, pitch: number, roll: number): Mat3 {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  // R = Ry(yaw) · Rx(pitch) · Rz(roll)
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}

export function applyMat3(m: Mat3, x: number, y: number, z: number, out: Vec3) {
  out.x = m[0] * x + m[1] * y + m[2] * z;
  out.y = m[3] * x + m[4] * y + m[5] * z;
  out.z = m[6] * x + m[7] * y + m[8] * z;
}

export interface RenderOptions {
  rotation: Mat3;
  /** Model translation in view space, applied after rotation. */
  translate: Vec3;
  scale: number;
  /** Camera distance to the origin along +Z (world sits in front of it). */
  camDist: number;
  /** Focal length in physical px (shared by x and y so cells don't distort). */
  focalPx: number;
  /** Screen-space centre of projection, in cells. */
  centerX: number;
  centerY: number;
  /** Light direction in view space (normalised, pointing *towards* the light). */
  light: Vec3;
  ambient: number;
  diffuse: number;
  /** Rim term brightens silhouette-grazing faces — it is what makes the
   *  aircraft read as an outline once glyphs quantise the shading away. */
  rim: number;
  /** Global luminance multiplier (used to dim the plane into the backdrop). */
  gain: number;
}

const va: Vec3 = { x: 0, y: 0, z: 0 };
const vb: Vec3 = { x: 0, y: 0, z: 0 };
const vc: Vec3 = { x: 0, y: 0, z: 0 };

/** Rasterise a mesh into the framebuffer. Two-sided shading (normals are
 *  flipped to face the camera) so triangle winding never matters. */
export function renderMesh(fb: Framebuffer, mesh: Mesh, opts: RenderOptions) {
  const { positions, triCount } = mesh;
  const {
    rotation, translate, scale, camDist, focalPx,
    centerX, centerY, light, ambient, diffuse, rim, gain,
  } = opts;

  for (let t = 0; t < triCount; t++) {
    const i = t * 9;
    // `?? 0` never fires — the loop bound keeps reads in range — it only
    // satisfies noUncheckedIndexedAccess on typed-array indexing.
    applyMat3(rotation, (positions[i] ?? 0) * scale, (positions[i + 1] ?? 0) * scale, (positions[i + 2] ?? 0) * scale, va);
    applyMat3(rotation, (positions[i + 3] ?? 0) * scale, (positions[i + 4] ?? 0) * scale, (positions[i + 5] ?? 0) * scale, vb);
    applyMat3(rotation, (positions[i + 6] ?? 0) * scale, (positions[i + 7] ?? 0) * scale, (positions[i + 8] ?? 0) * scale, vc);

    const az = va.z + translate.z + camDist;
    const bz = vb.z + translate.z + camDist;
    const cz = vc.z + translate.z + camDist;
    if (az <= 0.1 || bz <= 0.1 || cz <= 0.1) continue; // behind the camera

    // Face normal in view space, oriented towards the camera.
    const ux = vb.x - va.x, uy = vb.y - va.y, uz = vb.z - va.z;
    const wx = vc.x - va.x, wy = vc.y - va.y, wz = vc.z - va.z;
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-9) continue;
    nx /= nl; ny /= nl; nz /= nl;
    if (nz > 0) { nx = -nx; ny = -ny; nz = -nz; }

    const lambert = Math.max(0, nx * light.x + ny * light.y + nz * light.z);
    const grazing = 1 - Math.min(1, Math.abs(nz));
    const shade = (ambient + diffuse * lambert + rim * grazing * grazing) * gain;

    // Project to cell space.
    const ax = centerX + ((va.x + translate.x) / az) * focalPx / fb.cellW;
    const ay = centerY - ((va.y + translate.y) / az) * focalPx / fb.cellH;
    const bx = centerX + ((vb.x + translate.x) / bz) * focalPx / fb.cellW;
    const by = centerY - ((vb.y + translate.y) / bz) * focalPx / fb.cellH;
    const cx = centerX + ((vc.x + translate.x) / cz) * focalPx / fb.cellW;
    const cyy = centerY - ((vc.y + translate.y) / cz) * focalPx / fb.cellH;

    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(fb.w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cyy)));
    const maxY = Math.min(fb.h - 1, Math.ceil(Math.max(ay, by, cyy)));
    if (minX > maxX || minY > maxY) continue;

    const area = (bx - ax) * (cyy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) continue;
    const inv = 1 / area;

    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * inv;
        const w1 = ((cx - bx) * (py - by) - (cyy - by) * (px - bx)) * inv;
        const w2 = 1 - w0 - w1;
        // Same-sign test works for either winding because we divided by area.
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = w2 * az + w0 * bz + w1 * cz;
        const idx = y * fb.w + x;
        if (d < (fb.depth[idx] ?? Infinity)) {
          fb.depth[idx] = d;
          fb.lum[idx] = shade;
        }
      }
    }
  }
}

/** Additive point splat with depth test — stars, contrail particles. */
export function splat(
  fb: Framebuffer,
  x: number,
  y: number,
  depth: number,
  lum: number,
  radius: number,
) {
  const r = Math.max(0, radius);
  const minX = Math.max(0, Math.floor(x - r));
  const maxX = Math.min(fb.w - 1, Math.ceil(x + r));
  const minY = Math.max(0, Math.floor(y - r));
  const maxY = Math.min(fb.h - 1, Math.ceil(y + r));
  for (let cy = minY; cy <= maxY; cy++) {
    for (let cx = minX; cx <= maxX; cx++) {
      const dx = cx + 0.5 - x;
      const dy = cy + 0.5 - y;
      const dist = Math.hypot(dx, dy);
      if (dist > r + 0.5) continue;
      const idx = cy * fb.w + cx;
      if (depth >= (fb.depth[idx] ?? Infinity)) continue;
      const fall = r < 0.01 ? 1 : Math.max(0, 1 - dist / (r + 0.5));
      fb.lum[idx] = Math.min(1.2, (fb.lum[idx] ?? 0) + lum * fall);
    }
  }
}

/** Luminance → glyph. Space first so empty sky costs nothing to draw. */
export const RAMP = " .:-=+*#%@";

export function glyphFor(lum: number): string {
  if (lum <= 0.02) return " ";
  const i = Math.min(RAMP.length - 1, 1 + Math.floor(lum * (RAMP.length - 1)));
  return RAMP[i] ?? " ";
}
