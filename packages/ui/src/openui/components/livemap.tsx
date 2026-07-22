"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useTriggerAction } from "@openuidev/react-lang";
import { useMemo } from "react";
import Map, { Layer, Source, type MapMouseEvent } from "react-map-gl/mapbox";

import { Card, CardContent } from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

export interface LivemapProps {
  title: string;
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

  const { rows, error, loading, notice } = useQuery<PlaneRow>(
    "/api/live-planes",
    { bbox: bboxToParam(props.bbox) ?? null, ...interval },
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
    <Card className="overflow-hidden">
      <CardContent className="p-0">
        <div className="relative h-[420px] w-full">
          {loading ? (
            <Skeleton className="absolute inset-0" />
          ) : error ? (
            <p className="text-destructive p-4 text-sm">{error}</p>
          ) : (
            <Map
              mapboxAccessToken={token}
              initialViewState={DEFAULT_VIEW}
              mapStyle="mapbox://styles/mapbox/dark-v11"
              interactiveLayerIds={["planes"]}
              onClick={onClick}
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
              </Source>
            </Map>
          )}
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
