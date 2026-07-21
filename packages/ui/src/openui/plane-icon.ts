/**
 * The aircraft symbol for the Trajectory marker.
 *
 * Registered with `map.addImage` under an id we own, rather than referenced
 * from the style's sprite. That distinction is the whole point: `dark-v11` has
 * no `airport-15` — Mapbox dropped the Maki size suffix — and a symbol layer
 * pointing at a missing sprite icon renders *nothing at all*, silently, which
 * during replay is indistinguishable from playback being broken. The same
 * failure is live elsewhere in this repo (see the Livemap ticket). An image we
 * rasterise and register ourselves cannot go missing behind our back, and
 * `hasImage` lets the caller prove it arrived before drawing with it.
 *
 * The silhouette points **north at 0°** so `icon-rotate` can take a bearing
 * directly, with no offset to keep in sync with the rotation code.
 */

export const PLANE_IMAGE_ID = "contrail-plane";

/** Rendered size in CSS pixels. Drawn at 2× for retina, declared via pixelRatio. */
const SIZE = 24;
const SCALE = 2;

/**
 * Nose-up airliner: fuselage, swept wings, tailplane. Filled rather than
 * stroked — this is rasterised once into an RGBA bitmap, so a stroke-based
 * icon would need converting anyway, and the dark outline is baked in here to
 * keep the contrast the old glyph got from its halo.
 */
const PLANE_PATH =
  "M12 2 L13.2 7.5 L22 13.5 L22 15.5 L13.2 12.8 L13.2 18.5 L16 20.5 L16 22 " +
  "L12 20.8 L8 22 L8 20.5 L10.8 18.5 L10.8 12.8 L2 15.5 L2 13.5 L10.8 7.5 Z";

const PLANE_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${SIZE * SCALE}" height="${SIZE * SCALE}">` +
  `<path d="${PLANE_PATH}" fill="#ffffff" stroke="#0b1220" stroke-width="1.2" stroke-linejoin="round"/>` +
  `</svg>`;

/** Minimal surface we need off the map, so this stays testable and framework-free. */
interface ImageHost {
  hasImage(id: string): boolean;
  addImage(id: string, image: ImageData, options?: { pixelRatio?: number }): void;
}

/**
 * Rasterises the silhouette and registers it.
 *
 * Resolves `true` only when the image is genuinely present afterwards, so the
 * caller can decide between the icon and the glyph on fact rather than on
 * hope. Every failure path — no canvas context, a decode error, an SVG the
 * browser refuses — resolves `false` instead of throwing, because the fallback
 * is a working marker and an exception here would take the whole map down.
 */
export async function addPlaneImage(map: ImageHost): Promise<boolean> {
  try {
    if (map.hasImage(PLANE_IMAGE_ID)) return true;

    const image = await rasterise();
    if (!image) return false;

    map.addImage(PLANE_IMAGE_ID, image, { pixelRatio: SCALE });
    return map.hasImage(PLANE_IMAGE_ID);
  } catch {
    return false;
  }
}

/** SVG → ImageData. `ImageData` avoids handing Mapbox an element it may re-decode. */
async function rasterise(): Promise<ImageData | null> {
  const side = SIZE * SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;

  const context = canvas.getContext("2d");
  if (!context) return null;

  const element = new Image(side, side);
  // A data URI rather than a blob URL: nothing to revoke, and no chance of the
  // object URL outliving the image on a fast unmount.
  element.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(PLANE_SVG)}`;

  const loaded = await new Promise<boolean>((resolve) => {
    element.onload = () => resolve(true);
    element.onerror = () => resolve(false);
  });
  if (!loaded) return null;

  context.drawImage(element, 0, 0, side, side);
  return context.getImageData(0, 0, side, side);
}
