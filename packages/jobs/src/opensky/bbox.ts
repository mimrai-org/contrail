export interface BoundingBox {
  lamin: number;
  lomin: number;
  lamax: number;
  lomax: number;
}

/**
 * Continental US (CONUS), per ADR-0005. Above 400 sq° the /states/all cost
 * is flat (4 credits per call), the same as a global query.
 */
export const CONUS_BBOX: BoundingBox = {
  lamin: 24.4,
  lomin: -125,
  lamax: 49.4,
  lomax: -66.9,
};
