"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { Pause, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import Map, { Layer, Source } from "react-map-gl/mapbox";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent } from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Slider } from "@repo/ui/components/slider";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

export interface RoutemapProps {
  title: string;
  timeline?: boolean | null;
  month?: string | null;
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

interface MonthlyRouteRow extends Omit<RouteRow, "flights"> {
  months: string[];
  monthly: number[];
  total: number;
}

const DEFAULT_VIEW = { longitude: -98.5, latitude: 39.8, zoom: 3.2 };
// The dataset is worldwide — the busiest routes are Sydney–Melbourne and
// Delhi–Mumbai — and the COVID story doubly so (Berlin Tegel's closure is a
// headline dead route). The monthly modes therefore open on the world;
// the classic all-time view keeps its CONUS framing.
const WORLD_VIEW = { longitude: 0, latitude: 28, zoom: 1.2 };
const PLAY_INTERVAL_MS = 700;

/**
 * The route network: origin→destination Arcs weighted by flight volume.
 *
 * Three modes off one component, so the agent's vocabulary stays small:
 * - default: the all-time network from /api/top-routes, as before.
 * - month "YYYY-MM": a single month's snapshot — two of these in a Stack make
 *   a before/after comparison.
 * - timeline: a month slider with autoplay; the arcs thin out through March
 *   2020 and creep back. The monthly payload carries every month per route,
 *   so scrubbing is pure client-side recompute, no refetch.
 *
 * The width scale is fixed to the busiest route-month across the WHOLE range,
 * not the current month — otherwise the collapse would rescale itself away.
 */
export function Routemap({ props }: ComponentRenderProps<RoutemapProps>) {
  const monthlyMode = Boolean(props.timeline) || Boolean(props.month);

  const { rows, error, loading } = useQuery<RouteRow | MonthlyRouteRow>(
    monthlyMode ? "/api/route-months" : "/api/top-routes",
    { limit: props.limit ?? 300 },
  );

  const monthlyRows = monthlyMode ? (rows as MonthlyRouteRow[] | null) : null;
  const months = useMemo(
    () => monthlyRows?.[0]?.months ?? [],
    [monthlyRows],
  );

  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const startedRef = useRef(false);

  // Position and autoplay once the axis arrives. Autoplay only in timeline
  // mode, and never against a reduced-motion preference.
  useEffect(() => {
    if (months.length === 0 || startedRef.current) return;
    startedRef.current = true;
    const requested = props.month ? months.indexOf(props.month) : -1;
    setIndex(requested >= 0 ? requested : 0);
    if (props.timeline) {
      const reduced = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      setPlaying(!reduced);
    }
  }, [months, props.month, props.timeline]);

  useEffect(() => {
    if (!playing || months.length === 0) return;
    const id = setInterval(
      () => setIndex((i) => (i + 1) % months.length),
      PLAY_INTERVAL_MS,
    );
    return () => clearInterval(id);
  }, [playing, months.length]);

  // Fixed across the animation: the busiest route-month (or, in the static
  // mode, the busiest route) anchors the width scale.
  const maxFlights = useMemo(() => {
    if (!rows) return 1;
    if (monthlyRows) {
      return monthlyRows.reduce(
        (max, route) => Math.max(max, ...route.monthly),
        1,
      );
    }
    return (rows as RouteRow[]).reduce(
      (max, route) => Math.max(max, route.flights),
      1,
    );
  }, [rows, monthlyRows]);

  const { geojson, activeRoutes, monthFlights } = useMemo(() => {
    const list = rows ?? [];
    let active = 0;
    let flightsThisMonth = 0;

    const features = list.map((route) => {
      const flights = monthlyRows
        ? ((route as MonthlyRouteRow).monthly[index] ?? 0)
        : (route as RouteRow).flights;
      if (flights > 0) active += 1;
      flightsThisMonth += flights;
      return {
        type: "Feature" as const,
        geometry: {
          type: "LineString" as const,
          coordinates: [
            [route.o_lon, route.o_lat],
            [route.d_lon, route.d_lat],
          ],
        },
        properties: {
          flights,
          label: `${route.origin}→${route.destination}`,
        },
      };
    });

    return {
      geojson: { type: "FeatureCollection" as const, features },
      activeRoutes: active,
      monthFlights: flightsThisMonth,
    };
  }, [rows, monthlyRows, index]);

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  const currentMonth = months[index];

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
              initialViewState={monthlyMode ? WORLD_VIEW : DEFAULT_VIEW}
              mapStyle="mapbox://styles/mapbox/dark-v11"
              style={{ width: "100%", height: "100%" }}
            >
              <Source id="routes-src" type="geojson" data={geojson}>
                {/* Wide blurred pass under the crisp lines: the radar glow. */}
                <Layer
                  id="routes-glow"
                  type="line"
                  layout={{ "line-cap": "round" }}
                  paint={{
                    "line-color": "#38bdf8",
                    "line-blur": 4,
                    "line-opacity": [
                      "case",
                      ["==", ["get", "flights"], 0],
                      0,
                      0.22,
                    ],
                    "line-width": [
                      "interpolate",
                      ["linear"],
                      ["get", "flights"],
                      0,
                      1,
                      maxFlights,
                      9,
                    ],
                  }}
                />
                <Layer
                  id="routes"
                  type="line"
                  layout={{ "line-cap": "round" }}
                  paint={{
                    // A dead route this month stays as a ghost — the scar
                    // tissue of the network is part of the picture.
                    "line-color": [
                      "case",
                      ["==", ["get", "flights"], 0],
                      "#475569",
                      "#38bdf8",
                    ],
                    "line-opacity": [
                      "case",
                      ["==", ["get", "flights"], 0],
                      0.06,
                      0.5,
                    ],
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

          {monthlyMode && currentMonth ? (
            <div className="bg-background/70 absolute top-3 right-3 rounded px-3 py-1 font-mono text-2xl tabular-nums backdrop-blur">
              {currentMonth}
            </div>
          ) : null}

          <div className="bg-background/80 text-muted-foreground absolute bottom-2 left-2 rounded px-2 py-1 text-xs backdrop-blur">
            {rows
              ? monthlyMode
                ? `${activeRoutes.toLocaleString()}/${rows.length.toLocaleString()} routes flying · ${monthFlights.toLocaleString()} flights`
                : `${rows.length.toLocaleString()} routes`
              : "—"}
            {props.title ? ` · ${props.title}` : ""}
          </div>
        </div>

        {props.timeline && months.length > 0 ? (
          <div className="flex items-center gap-3 border-t px-4 py-3">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? <Pause /> : <Play />}
            </Button>
            <Slider
              className="flex-1"
              min={0}
              max={months.length - 1}
              step={1}
              value={index}
              onValueChange={(value) => {
                setPlaying(false);
                setIndex(Array.isArray(value) ? (value[0] ?? 0) : value);
              }}
            />
            <div className="text-muted-foreground w-16 text-right font-mono text-xs tabular-nums">
              {currentMonth}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
