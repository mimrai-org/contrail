/** Runtime bounds for query inputs (report Phase 2.4): these queries back
 * agent Tools, so out-of-range values must fail fast and loudly instead of
 * turning into unbounded scans or nonsense SQL. */

export function assertIntInRange(
  name: string,
  value: number,
  min: number,
  max: number,
): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(
      `${name} must be an integer in [${min}, ${max}], got ${value}`,
    );
  }
}

export interface BoundingBoxParams {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

export function assertBoundingBox(bbox: BoundingBoxParams): void {
  for (const [name, value, min, max] of [
    ["latMin", bbox.latMin, -90, 90],
    ["latMax", bbox.latMax, -90, 90],
    ["lonMin", bbox.lonMin, -180, 180],
    ["lonMax", bbox.lonMax, -180, 180],
  ] as const) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${name} must be a finite number in [${min}, ${max}], got ${value}`);
    }
  }
  if (bbox.latMin >= bbox.latMax || bbox.lonMin >= bbox.lonMax) {
    throw new RangeError(
      "bounding box must satisfy latMin < latMax and lonMin < lonMax",
    );
  }
}
