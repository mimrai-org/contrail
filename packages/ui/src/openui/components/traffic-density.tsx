"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useIsStreaming } from "@openuidev/react-lang";
import { useMemo } from "react";
import Map, { Layer, Source } from "react-map-gl/mapbox";

import { Card, CardContent } from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

export interface TrafficDensityProps {
  // Every field is optional at runtime even though the agent is asked for a
  // title: openui-lang renders the component while its props are still
  // streaming in — see LivemapProps, which this contract mirrors.
  title?: string | null;
  /** Region as [latMin, latMax, lonMin, lonMax]; arrives a number at a time. */
  bbox?: number[] | null;
  sinceMinutes?: number | null;
  /** ISO 8601 start of an absolute interval; pairs with `to`. */
  from?: string | null;
  /** ISO 8601 end of an absolute interval; pairs with `from`. */
  to?: string | null;
}

interface DensityCellRow {
  cell: string;
  lon: number;
  lat: number;
  count: number;
}

/** CONUS, matching the ingestion Bounding Box. */
const DEFAULT_VIEW = { longitude: -98.5, latitude: 39.8, zoom: 3.2 };

/** The read API's cap, densest cells first. At the cap the count is a
 * truncation, not a total — the caption must say so. */
const CELL_LIMIT = 20_000;

// The three streaming guards below are Livemap's, verbatim — a half-written
// bbox or timestamp is not yet an instruction. See livemap.tsx for the full
// reasoning; the contract must stay identical so the two components read the
// same agent output the same way.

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

function bboxIncomplete(bbox?: number[] | null) {
  if (!Array.isArray(bbox)) return false;
  return bbox.length < 4 || !bbox.every((n) => Number.isFinite(n));
}

const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function timestampIncomplete(value?: string | null) {
  if (value == null) return false;
  return !ISO_INSTANT.test(value);
}

/**
 * Traffic concentration over a window, drawn as a Mapbox heatmap.
 *
 * Each point is the centre of a geohash-5 cell (~4.9 km) weighted by how many
 * State Vectors landed in it — the first reader of the `traffic_density`
 * SummingMergeTree that the ingestion MV has been filling since day one. The
 * agent supplies only a bounding box and a window; the cells are fetched here.
 */
export function TrafficDensity({
  props,
}: ComponentRenderProps<TrafficDensityProps>) {
  // A lookback and an absolute interval are mutually exclusive at the read
  // API, so the default lookback is applied only when no interval was asked
  // for — sending both would be rejected as a contradiction, not merged.
  const interval =
    props.from != null || props.to != null
      ? { from: props.from ?? null, to: props.to ?? null }
      : { sinceMinutes: props.sinceMinutes ?? 60 };

  // Hold the read while a bbox or timestamp is still streaming in — firing on
  // a half-written box would query a continent the answer was never about.
  // Gated on `streaming`: after the turn ends a malformed value is the final
  // word, and falls back rather than leaving a skeleton up forever.
  const streaming = useIsStreaming();
  const pending =
    streaming &&
    (bboxIncomplete(props.bbox) ||
      timestampIncomplete(props.from) ||
      timestampIncomplete(props.to));

  const { rows, error, loading, notice } = useQuery<DensityCellRow>(
    "/api/traffic-density",
    pending ? null : { bbox: bboxToParam(props.bbox) ?? null, ...interval },
  );

  const geojson = useMemo(() => {
    const cells = rows ?? [];
    // A raw-count weight lets one runway-adjacent cell saturate the ramp and
    // erase every secondary corridor. Normalising against the densest cell
    // and compressing with a square root keeps the ordering while letting
    // mid-weight structure — approach paths, airways — stay visible.
    const maxCount = cells.reduce((max, cell) => Math.max(max, cell.count), 0);
    return {
      type: "FeatureCollection" as const,
      features: cells.map((cell) => ({
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [cell.lon, cell.lat],
        },
        properties: {
          count: cell.count,
          weight: maxCount > 0 ? Math.sqrt(cell.count / maxCount) : 0,
        },
      })),
    };
  }, [rows]);

  // Frame the asked-for region, not the data: density cells tile essentially
  // the whole queried box, so unlike Livemap there is nothing sparser to fit —
  // the bbox prop *is* the honest frame. Read once, at mount, like Livemap.
  const bounds = useMemo(() => {
    const bbox = bboxToParam(props.bbox);
    if (!bbox) return null;
    return [
      [bbox.lonMin, bbox.latMin],
      [bbox.lonMax, bbox.latMax],
    ] as [[number, number], [number, number]];
  }, [props.bbox]);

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
              initialViewState={
                bounds
                  ? { bounds, fitBoundsOptions: { padding: 48, maxZoom: 9 } }
                  : DEFAULT_VIEW
              }
              mapStyle="mapbox://styles/mapbox/dark-v11"
              style={{ width: "100%", height: "100%" }}
            >
              <Source id="density-src" type="geojson" data={geojson}>
                <Layer
                  id="density"
                  type="heatmap"
                  paint={{
                    "heatmap-weight": ["get", "weight"],
                    // Zoomed out, cells overlap heavily — keep intensity low
                    // so hubs read as peaks, not one continental blob. Zoomed
                    // in they separate, so intensity and radius both grow to
                    // keep the surface continuous.
                    "heatmap-intensity": [
                      "interpolate",
                      ["linear"],
                      ["zoom"],
                      3,
                      0.8,
                      9,
                      3,
                    ],
                    "heatmap-radius": [
                      "interpolate",
                      ["linear"],
                      ["zoom"],
                      3,
                      6,
                      6,
                      14,
                      9,
                      30,
                    ],
                    // Livemap's palette, as a ramp: quiet airspace in the
                    // plane-marker blue, hotspots in the highlight amber.
                    "heatmap-color": [
                      "interpolate",
                      ["linear"],
                      ["heatmap-density"],
                      0,
                      "rgba(56, 189, 248, 0)",
                      0.2,
                      "rgba(56, 189, 248, 0.35)",
                      0.45,
                      "#38bdf8",
                      0.7,
                      "#f59e0b",
                      1,
                      "#fde68a",
                    ],
                    "heatmap-opacity": 0.85,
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
            {rows
              ? `${rows.length === CELL_LIMIT ? "densest " : ""}${rows.length.toLocaleString()} cells`
              : "—"}
            {/* An absolute interval is not the live picture. Say which one
                this is, rather than letting a past window read as now. */}
            {props.from != null || props.to != null
              ? ` · ${props.from ?? "…"} → ${props.to ?? "…"}`
              : ` · last ${props.sinceMinutes ?? 60} min`}
            {props.title ? ` · ${props.title}` : ""}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
