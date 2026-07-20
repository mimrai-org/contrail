"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useMemo } from "react";
import Map, { Layer, Source } from "react-map-gl/mapbox";

import { Card, CardContent } from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

export interface RoutemapProps {
  title: string;
  limit?: number | null;
}

interface RouteRow {
  origin: string;
  destination: string;
  o_lon: number;
  o_lat: number;
  d_lon: number;
  d_lat: number;
  flights: number;
}

const DEFAULT_VIEW = { longitude: -98.5, latitude: 39.8, zoom: 3.2 };

/**
 * The route network: origin→destination Arcs weighted by flight volume.
 *
 * Drawn as great-circle-ish lines rather than true arcs — a straight segment in
 * Mapbox's projection is adequate at CONUS scale and avoids a second rendering
 * system. Line width encodes volume, so the busy corridors read at a glance.
 */
export function Routemap({ props }: ComponentRenderProps<RoutemapProps>) {
  const { rows, error, loading } = useQuery<RouteRow>("/api/top-routes", {
    limit: props.limit ?? 300,
  });

  const { geojson, maxFlights } = useMemo(() => {
    const features = (rows ?? []).map((route) => ({
      type: "Feature" as const,
      geometry: {
        type: "LineString" as const,
        coordinates: [
          [route.o_lon, route.o_lat],
          [route.d_lon, route.d_lat],
        ],
      },
      properties: {
        flights: route.flights,
        label: `${route.origin}→${route.destination}`,
      },
    }));

    return {
      geojson: { type: "FeatureCollection" as const, features },
      maxFlights: (rows ?? []).reduce(
        (max, route) => Math.max(max, route.flights),
        1,
      ),
    };
  }, [rows]);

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
              style={{ width: "100%", height: "100%" }}
            >
              <Source id="routes-src" type="geojson" data={geojson}>
                <Layer
                  id="routes"
                  type="line"
                  layout={{ "line-cap": "round" }}
                  paint={{
                    "line-color": "#38bdf8",
                    "line-opacity": 0.45,
                    "line-width": [
                      "interpolate",
                      ["linear"],
                      ["get", "flights"],
                      0,
                      0.4,
                      maxFlights,
                      4,
                    ],
                  }}
                />
              </Source>
            </Map>
          )}
          <div className="bg-background/80 text-muted-foreground absolute bottom-2 left-2 rounded px-2 py-1 text-xs backdrop-blur">
            {rows ? `${rows.length.toLocaleString()} routes` : "—"}
            {props.title ? ` · ${props.title}` : ""}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
