export interface BoundingBox {
  lamin: number;
  lomin: number;
  lamax: number;
  lomax: number;
}

/**
 * EEUU continental (CONUS), ADR-0005. Con >400 sq° el coste de /states/all es
 * plano (4 créditos), igual que una consulta global.
 */
export const CONUS_BBOX: BoundingBox = {
  lamin: 24.4,
  lomin: -125,
  lamax: 49.4,
  lomax: -66.9,
};
