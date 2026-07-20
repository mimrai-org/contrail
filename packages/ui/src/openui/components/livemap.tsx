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

  const { rows, error, loading } = useQuery<PlaneRow>("/api/live-planes", {
    bbox: bboxToParam(props.bbox) ?? null,
    sinceSeconds: props.sinceSeconds ?? 90,
  });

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
          // A missing heading is unknown, not north — draw those upright and
          // let the operator see they carry no orientation (audit JOBS-05).
          heading: plane.heading ?? 0,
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
    if (callsign) triggerAction(`Tell me about flight ${callsign}.`);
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
                    "icon-image": "airport-15",
                    "icon-rotate": ["get", "heading"],
                    "icon-rotation-alignment": "map",
                    "icon-allow-overlap": true,
                    "icon-size": [
                      "case",
                      ["==", ["get", "highlighted"], 1],
                      1.4,
                      0.9,
                    ],
                  }}
                  paint={{
                    "icon-color": [
                      "case",
                      ["==", ["get", "highlighted"], 1],
                      "#f59e0b",
                      "#38bdf8",
                    ],
                  }}
                />
              </Source>
            </Map>
          )}
          <div className="bg-background/80 text-muted-foreground absolute bottom-2 left-2 rounded px-2 py-1 text-xs backdrop-blur">
            {rows ? `${rows.length.toLocaleString()} aircraft` : "—"}
            {props.title ? ` · ${props.title}` : ""}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
