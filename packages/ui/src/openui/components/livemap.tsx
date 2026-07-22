"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { useMemo, useState } from "react";
import Map, { Layer, Source, type MapMouseEvent } from "react-map-gl/mapbox";

import { Card, CardContent } from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

export interface LivemapProps {
  // Every field is optional at runtime even though the agent is asked for a
  // title: openui-lang renders the component while its props are still
  // streaming in, so a prop is `undefined` until its token arrives — and an
  // array prop is *partially filled* while its elements arrive one by one.
  title?: string | null;
  /** Region as [latMin, latMax, lonMin, lonMax]; arrives a number at a time. */
  bbox?: number[] | null;
  sinceSeconds?: number | null;
  /** ISO 8601 start of an absolute interval; pairs with `to`. */
  from?: string | null;
  /** ISO 8601 end of an absolute interval; pairs with `from`. */
  to?: string | null;
  highlight?: string | null;
}

interface PlaneRow {
  icao24: string;
  callsign: string;
  origin_country: string;
  lon: number;
  lat: number;
  geo_altitude: number | null;
  velocity: number | null;
  heading: number | null;
  ts: number;
}

/** CONUS, matching the ingestion Bounding Box. */
const DEFAULT_VIEW = { longitude: -98.5, latitude: 39.8, zoom: 3.2 };

function bboxToParam(bbox?: number[] | null) {
  if (!bbox || bbox.length !== 4) return undefined;
  const [latMin, latMax, lonMin, lonMax] = bbox as [
    number,
    number,
    number,
    number,
  ];
  return { latMin, latMax, lonMin, lonMax };
}

/**
 * Whether a bbox is still being typed rather than absent.
 *
 * The two are opposite instructions and look alike for three of the four
 * numbers: an omitted bbox means "all of CONUS", while `[25, 31, -88]` is
 * "over Florida" one token from being sayable. Reading the half-written box as
 * the CONUS default fires a continent-wide query that is thrown away a moment
 * later — and, worse, frames the map on a continent the answer was never
 * about.
 */
function bboxIncomplete(bbox?: number[] | null) {
  if (!Array.isArray(bbox)) return false;
  return bbox.length < 4 || !bbox.every((n) => Number.isFinite(n));
}

/**
 * An ISO 8601 UTC instant, whole — zone designator and all.
 *
 * A timestamp streams in left to right, and its prefixes are themselves valid
 * dates: `2026-07-20T13` parses, and would ask for a window the agent never
 * meant. Only the complete form is an instruction.
 */
const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function timestampIncomplete(value?: string | null) {
  if (value == null) return false;
  return !ISO_INSTANT.test(value);
}

/**
 * The box the aircraft actually occupy, in Mapbox `[[w,s],[e,n]]` order.
 *
 * The answer to "what's flying over Florida" is the *planes*, not the country
 * they sit in — opening at CONUS makes the user pan and zoom to find what they
 * just asked for. Preferring the data over `props.bbox` also keeps the frame
 * honest when the agent hands over a box far looser than the result.
 */
function planeBounds(
  rows: PlaneRow[],
): [[number, number], [number, number]] | null {
  if (rows.length === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const plane of rows) {
    if (plane.lon < west) west = plane.lon;
    if (plane.lon > east) east = plane.lon;
    if (plane.lat < south) south = plane.lat;
    if (plane.lat > north) north = plane.lat;
  }
  // A single aircraft collapses the box to a point, which Mapbox cannot fit.
  // Pad it into something with area rather than letting fitBounds throw.
  if (west === east) {
    west -= 0.25;
    east += 0.25;
  }
  if (south === north) {
    south -= 0.25;
    north += 0.25;
  }
  return [
    [west, south],
    [east, north],
  ];
}

/**
 * Live radar: the last known State Vector of every airborne aircraft, drawn as
 * a heading-oriented symbol layer.
 *
 * The agent supplies only a bounding box and a window — the aircraft are
 * fetched here. Clicking one turns the visual selection into a chat turn, so
 * the user never has to type a callsign.
 */
export function Livemap({ props }: ComponentRenderProps<LivemapProps>) {
  const triggerAction = useTriggerAction();

  // A lookback and an absolute interval are mutually exclusive at the read
  // API, so the default lookback is applied only when no interval was asked
  // for — sending both would be rejected as a contradiction, not merged.
  const interval =
    props.from != null || props.to != null
      ? { from: props.from ?? null, to: props.to ?? null }
      : { sinceSeconds: props.sinceSeconds ?? 90 };

  // Half-written parameters are not yet an instruction. While the response is
  // still streaming, a partial bbox or timestamp holds the read rather than
  // firing one that is known to be wrong — `useQuery` treats `null` params as
  // "not known yet" and stays in its loading state, so the component shows its
  // skeleton instead of a continent it was never asked about, and the map
  // mounts once, already framed. Gated on `streaming`: after the turn ends a
  // malformed value is the final word, and falls back as it always did rather
  // than leaving a skeleton up forever.
  const streaming = useIsStreaming();
  const pending =
    streaming &&
    (bboxIncomplete(props.bbox) ||
      timestampIncomplete(props.from) ||
      timestampIncomplete(props.to));

  const { rows, error, loading, notice } = useQuery<PlaneRow>(
    "/api/live-planes",
    pending ? null : { bbox: bboxToParam(props.bbox) ?? null, ...interval },
  );

  const geojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: (rows ?? []).map((plane) => ({
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [plane.lon, plane.lat],
        },
        properties: {
          icao24: plane.icao24,
          callsign: plane.callsign?.trim() || plane.icao24,
          // A missing heading is unknown, not north (audit JOBS-05). Carry the
          // fact as its own flag so the layer can draw those as a
          // non-directional glyph, rather than a plane that merely happens to
          // point north and is indistinguishable from one that genuinely does.
          heading: plane.heading ?? 0,
          headingKnown: plane.heading == null ? 0 : 1,
          highlighted:
            props.highlight &&
            (plane.callsign?.trim() === props.highlight.trim() ||
              plane.icao24 === props.highlight)
              ? 1
              : 0,
        },
      })),
    }),
    [rows, props.highlight],
  );

  // Read once, at mount: `initialViewState` is not reactive, and the Map only
  // mounts after the first rows land, so this is the frame the user opens on.
  const bounds = useMemo(() => planeBounds(rows ?? []), [rows]);

  // The aircraft under the pointer, by icao24. Plain state rather than
  // `setFeatureState`: the size change has to happen in a layout property,
  // which feature state cannot reach, and the tooltip re-renders on hover
  // anyway — so the cheaper channel would buy nothing here.
  const [hovered, setHovered] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    callsign: string;
  } | null>(null);

  // Nothing about a symbol layer says "clickable" on its own. The pointer
  // cursor, the enlarged glyph and the callsign label are the three signals
  // that a click here is a chat turn (`onClick` below), not decoration.
  const onMouseMove = (event: MapMouseEvent) => {
    const feature = event.features?.[0];
    const icao24 = feature?.properties?.icao24 as string | undefined;
    setHovered(icao24 ?? null);
    setTooltip(
      icao24
        ? {
            x: event.point.x,
            y: event.point.y,
            callsign:
              (feature?.properties?.callsign as string | undefined) ?? icao24,
          }
        : null,
    );
  };

  const onMouseLeave = () => {
    setHovered(null);
    setTooltip(null);
  };

  const onClick = (event: MapMouseEvent) => {
    const feature = event.features?.[0];
    if (!feature) return;
    const callsign = feature.properties?.callsign as string | undefined;
    const icao24 = feature.properties?.icao24 as string | undefined;
    if (!callsign || !icao24) return;
    // The address travels with the click. A Trajectory is addressed by icao24,
    // and nothing in the agent's tools maps a callsign to one — the anomaly
    // tools happen to return both, which used to make an events lookup the
    // accidental price of drawing a path (ADR-0009). Handing over what the map
    // already knows makes a click a zero-tool turn.
    triggerAction(
      `Show the trajectory of flight ${callsign} (icao24 ${icao24}) for its current flight.`,
    );
  };

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

  if (!token) {
    return (
      <Card>
        <CardContent className="text-muted-foreground p-4 text-sm">
          NEXT_PUBLIC_MAPBOX_TOKEN is not set — the map cannot render.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden py-0">
      <CardContent className="p-0">
        <div className="relative h-[420px] w-full">
          {loading ? (
            <Skeleton className="absolute inset-0" />
          ) : error ? (
            <p className="text-destructive p-4 text-sm">{error}</p>
          ) : (
            <Map
              mapboxAccessToken={token}
              // The frame is chosen once, from the aircraft this render is
              // about. Re-fitting on every refetch would yank the map out from
              // under a user who had panned somewhere on purpose.
              initialViewState={
                bounds
                  ? { bounds, fitBoundsOptions: { padding: 48, maxZoom: 9 } }
                  : DEFAULT_VIEW
              }
              mapStyle="mapbox://styles/mapbox/dark-v11"
              interactiveLayerIds={["planes"]}
              cursor={tooltip ? "pointer" : "grab"}
              onClick={onClick}
              onMouseMove={onMouseMove}
              onMouseLeave={onMouseLeave}
              style={{ width: "100%", height: "100%" }}
            >
              <Source id="planes-src" type="geojson" data={geojson}>
                <Layer
                  id="planes"
                  type="symbol"
                  layout={{
                    // A rotated glyph, not a sprite icon: `dark-v11` dropped
                    // `airport-15`, and a symbol layer pointing at a missing
                    // sprite draws nothing at all, silently (issue 16). Glyphs
                    // come from the style's own font stack, so the marker cannot
                    // vanish behind our back — the same route Trajectory's
                    // fallback marker takes. Known heading → a directional ▲
                    // that rotates; unknown heading → a non-directional ◆, so
                    // the two are never confused.
                    "text-field": [
                      "case",
                      ["==", ["get", "headingKnown"], 1],
                      "▲",
                      "◆",
                    ],
                    "text-rotate": ["get", "heading"],
                    "text-rotation-alignment": "map",
                    "text-allow-overlap": true,
                    "text-ignore-placement": true,
                    // Layout properties are evaluated without feature state —
                    // referencing `feature-state` here invalidates the whole
                    // layout block and the layer draws nothing at all, silently
                    // (the issue-16 failure again). Hover emphasis therefore
                    // lives in `planes-hover` below, never in this layout.
                    "text-size": [
                      "case",
                      ["==", ["get", "highlighted"], 1],
                      20,
                      14,
                    ],
                  }}
                  paint={{
                    "text-color": [
                      "case",
                      ["==", ["get", "highlighted"], 1],
                      "#f59e0b",
                      "#38bdf8",
                    ],
                    "text-halo-color": "#0b1220",
                    "text-halo-width": 1.5,
                  }}
                />
                {/* The hovered aircraft, redrawn on top at a size and colour the
                    base layer's static layout cannot express. A filter on the
                    aircraft's own address, rather than feature state, because
                    the size change has to happen in `layout`. Not interactive:
                    it would double every feature under the pointer. */}
                <Layer
                  id="planes-hover"
                  type="symbol"
                  filter={["==", ["get", "icao24"], hovered ?? ""]}
                  layout={{
                    "text-field": [
                      "case",
                      ["==", ["get", "headingKnown"], 1],
                      "▲",
                      "◆",
                    ],
                    "text-rotate": ["get", "heading"],
                    "text-rotation-alignment": "map",
                    "text-allow-overlap": true,
                    "text-ignore-placement": true,
                    "text-size": 20,
                  }}
                  paint={{
                    "text-color": "#ffffff",
                    "text-halo-color": "#38bdf8",
                    "text-halo-width": 2.5,
                  }}
                />
              </Source>
            </Map>
          )}
          {tooltip ? (
            <div
              className="bg-background/90 text-foreground pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded border px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap backdrop-blur"
              style={{ left: tooltip.x, top: tooltip.y - 12 }}
            >
              {tooltip.callsign}
              <span className="text-muted-foreground"> · click to track</span>
            </div>
          ) : null}
          {notice ? (
            <div className="bg-background/80 text-muted-foreground absolute top-2 left-2 max-w-[80%] rounded px-2 py-1 text-xs backdrop-blur">
              {notice}
            </div>
          ) : null}
          <div className="bg-background/80 text-muted-foreground absolute bottom-2 left-2 rounded px-2 py-1 text-xs backdrop-blur">
            {rows ? `${rows.length.toLocaleString()} aircraft` : "—"}
            {/* An absolute interval is not live radar. Say which one this is,
                rather than letting a past window read as the present. */}
            {props.from != null || props.to != null
              ? ` · ${props.from ?? "…"} → ${props.to ?? "…"}`
              : ""}
            {props.title ? ` · ${props.title}` : ""}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
