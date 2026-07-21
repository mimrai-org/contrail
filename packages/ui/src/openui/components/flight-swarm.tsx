"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Map from "react-map-gl/mapbox";
import type { MapRef } from "react-map-gl/mapbox";

import { Button } from "@repo/ui/components/button";
import { Calendar } from "@repo/ui/components/calendar";
import { Card, CardContent } from "@repo/ui/components/card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

export interface FlightSwarmProps {
  title: string;
  /** One or two "YYYY-MM-DD" days; two render side by side on a shared clock. */
  dates: string[];
  /** [latMin, latMax, lonMin, lonMax]. Omit for the whole world. */
  bbox?: number[] | null;
  /** Wall-clock seconds one simulated day takes. Defaults to 45. */
  durationSec?: number | null;
  /** Render on the 3D globe instead of the flat mercator map. */
  globe?: boolean | null;
  /** Max flights fetched per day. Defaults to 60,000. */
  limit?: number | null;
}

/**
 * Structural subset of ComponentRenderProps: the playground renders this
 * component directly (no renderNode to hand it), and a `{ props }`-only
 * signature stays assignable to the library's renderer type.
 */
type FlightSwarmRenderProps = Pick<
  ComponentRenderProps<FlightSwarmProps>,
  "props"
>;

interface SwarmDay {
  date: string;
  /** [t0, t1, o_lon, o_lat, d_lon, d_lat] per flight; t in seconds from 00:00 UTC. */
  tracks: number[][];
}

interface PanelHandle {
  draw: (simSeconds: number) => void;
  clear: () => void;
}

const DAY_SECONDS = 86400;
const DOT_COLOR = "rgba(186, 230, 253, 0.85)";
const TRAIL_FADE = "rgba(0, 0, 0, 0.18)";
const WORLD_VIEW = { longitude: 0, latitude: 26, zoom: 1.1 };
const GLOBE_VIEW = { longitude: -35, latitude: 22, zoom: 1.35 };
const D2R = Math.PI / 180;
/** cos of the visibility cutoff from the globe's screen-facing center (~86°). */
const HORIZON_COS = 0.06;

const MIN_DATE = "2019-01-01";
const MAX_DATE = "2021-06-30";
const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** The same region presets the playground auditioned with. */
const REGIONS = [
  { key: "world", label: "World", bbox: null as number[] | null },
  { key: "europe", label: "Europe", bbox: [34, 62, -12, 32] },
  { key: "conus", label: "CONUS", bbox: [24, 50, -125, -66] },
];

const DURATIONS = [30, 45, 90];

function clampDate(value: string): string {
  if (value < MIN_DATE) return MIN_DATE;
  if (value > MAX_DATE) return MAX_DATE;
  return value;
}

/** "YYYY-MM-DD" ↔ local Date, immune to timezone off-by-one. */
function toLocalDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 2019, (m ?? 1) - 1, d ?? 1);
}

function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * The natural second day for a comparison: the same calendar day one year
 * across the collapse (2019↔2020; 2021 pairs back to 2019). Leap day maps to
 * Feb 28, and everything clamps into the dataset window.
 */
function counterpartDate(date: string): string {
  const year = date.slice(0, 4);
  let monthDay = date.slice(4);
  if (monthDay === "-02-29") monthDay = "-02-28";
  const counterpart =
    year === "2019" ? `2020${monthDay}` : `2019${monthDay}`;
  return clampDate(counterpart);
}

function formatClock(simSeconds: number): string {
  const clamped = Math.max(0, Math.min(DAY_SECONDS, simSeconds));
  const h = Math.floor(clamped / 3600) % 24;
  const m = Math.floor((clamped % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} UTC`;
}

function formatDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  // An impossible date (e.g. 2019-02-31) must degrade to the raw string —
  // Intl.format throws a RangeError on invalid dates, which would take the
  // whole chat down with it.
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

/**
 * Every flight of a day as a moving dot — the EUROCONTROL-style replay. Two
 * days side by side share one clock, so April 2019's thousands and April
 * 2020's hundreds drain in lockstep.
 *
 * The agent supplies the OPENING state; the reader owns it from there. The
 * controls the playground auditioned live inside the component now: per-panel
 * date pickers, one/two-day comparison, region presets, flat/globe and day
 * length. A fresh agent emission (new props) resets the interaction via the
 * key on SwarmInteractive.
 *
 * Positions are interpolated between origin and destination across each
 * flight's firstseen→lastseen window (the dataset has no en-route tracks);
 * the caption says so. Rendering is a single rAF loop over typed arrays on
 * plain canvases — React never re-renders during playback — with two paths:
 *
 * - Fast path (mercator, camera idle): endpoints are projected to pixels
 *   once, and each frame lerps in pixel space. ~100K flights at 60 fps.
 * - Direct path (globe, or while the user pans/zooms): only the flights
 *   airborne at sim-time (~10% of a day) are projected through the live
 *   camera each frame; on the globe, the far hemisphere is culled by angular
 *   distance so back-side dots don't fold into the visible disc.
 *
 * Additive blending makes overlapping dots burn brighter, which is how
 * density reads as heat; a destination-out fade leaves comet trails
 * (screen-space, so they reset on camera moves).
 */
export function FlightSwarm({ props }: FlightSwarmRenderProps) {
  // The Renderer re-parses on every stream chunk, so this component can
  // mount with a half-typed props object — dates like "2019-04-0" mid-token.
  // Only complete ISO days pass; until one arrives, hold a placeholder.
  // When the stream finishes, the props (and therefore the key) change and
  // the real thing mounts fresh.
  const dates = (props.dates ?? [])
    .filter((date) => typeof date === "string" && DATE_SHAPE.test(date))
    .slice(0, 2);
  const bbox =
    Array.isArray(props.bbox) &&
    props.bbox.length === 4 &&
    props.bbox.every((value) => typeof value === "number")
      ? props.bbox
      : null;
  const resetKey = JSON.stringify([
    dates,
    bbox,
    props.durationSec ?? null,
    props.globe ?? null,
  ]);

  if (dates.length === 0) {
    return (
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <Skeleton className="h-[380px] w-full" />
        </CardContent>
      </Card>
    );
  }

  return (
    <SwarmInteractive
      key={resetKey}
      title={props.title}
      initialDates={dates}
      initialBbox={bbox}
      initialDuration={props.durationSec ?? 45}
      initialGlobe={Boolean(props.globe)}
      limit={props.limit ?? 60000}
    />
  );
}

interface SwarmInteractiveProps {
  title: string;
  initialDates: string[];
  initialBbox: number[] | null;
  initialDuration: number;
  initialGlobe: boolean;
  limit: number;
}

function SwarmInteractive({
  title,
  initialDates,
  initialBbox,
  initialDuration,
  initialGlobe,
  limit,
}: SwarmInteractiveProps) {
  const [dates, setDates] = useState<string[]>(() =>
    initialDates.map(clampDate),
  );
  const [bbox, setBbox] = useState<number[] | null>(initialBbox);
  const [globe, setGlobe] = useState(initialGlobe);
  const [durationSec, setDurationSec] = useState(initialDuration);

  const panelsRef = useRef<Record<string, PanelHandle>>({});
  const simRef = useRef(0);
  const scrubRef = useRef<HTMLInputElement | null>(null);
  const autoplayedRef = useRef(false);
  const [playing, setPlaying] = useState(false);

  const renderFrame = useCallback((simSeconds: number) => {
    for (const panel of Object.values(panelsRef.current)) {
      panel.draw(simSeconds);
    }
    if (scrubRef.current) {
      scrubRef.current.value = String(Math.round(simSeconds));
    }
  }, []);

  const clearPanels = useCallback(() => {
    for (const panel of Object.values(panelsRef.current)) panel.clear();
  }, []);

  // Each panel fetches its own day and registers here when ready; the first
  // one to arrive starts the clock — unless the user prefers reduced motion.
  const register = useCallback(
    (panelId: string, handle: PanelHandle | null) => {
      if (handle) {
        panelsRef.current[panelId] = handle;
        handle.draw(simRef.current);
        if (!autoplayedRef.current) {
          autoplayedRef.current = true;
          const reduced = window.matchMedia?.(
            "(prefers-reduced-motion: reduce)",
          ).matches;
          setPlaying(!reduced);
        }
      } else {
        delete panelsRef.current[panelId];
      }
    },
    [],
  );

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const speed = DAY_SECONDS / durationSec;

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      let sim = simRef.current + dt * speed;
      if (sim > DAY_SECONDS) {
        sim = 0;
        clearPanels();
      }
      simRef.current = sim;
      renderFrame(sim);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationSec, renderFrame, clearPanels]);

  const scrubTo = useCallback(
    (simSeconds: number) => {
      setPlaying(false);
      simRef.current = simSeconds;
      clearPanels();
      renderFrame(simSeconds);
    },
    [clearPanels, renderFrame],
  );

  const setDate = useCallback((index: number, value: string) => {
    if (!value) return;
    const next = clampDate(value);
    setDates((current) =>
      current.map((date, i) => (i === index ? next : date)),
    );
  }, []);

  const comparing = dates.length > 1;
  const activeRegion = REGIONS.find(
    (region) => JSON.stringify(region.bbox) === JSON.stringify(bbox),
  );

  return (
    <Card className="overflow-hidden">
      <CardContent className="p-0">
        {
          <>
            <div
              className={comparing ? "grid gap-px sm:grid-cols-2" : "grid"}
            >
              {/* Keyed WITHOUT the date on purpose: a date change must swap
                  this panel's data in place, not remount its map — and must
                  never touch the neighbouring panel. */}
              {dates.map((date, index) => (
                <SwarmPanel
                  key={`${index}|${JSON.stringify(bbox)}|${globe}`}
                  panelId={String(index)}
                  date={date}
                  onDateChange={(value) => setDate(index, value)}
                  bbox={bbox}
                  globe={globe}
                  limit={limit}
                  register={register}
                />
              ))}
            </div>

            <div className="flex items-center gap-3 border-t px-4 py-3">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={playing ? "Pause" : "Play"}
                onClick={() => setPlaying((value) => !value)}
              >
                {playing ? <Pause /> : <Play />}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Restart"
                onClick={() => {
                  simRef.current = 0;
                  clearPanels();
                  renderFrame(0);
                }}
              >
                <RotateCcw />
              </Button>
              <input
                ref={scrubRef}
                type="range"
                min={0}
                max={DAY_SECONDS}
                step={60}
                defaultValue={0}
                aria-label="Time of day"
                className="accent-primary min-w-0 flex-1"
                onChange={(event) => scrubTo(Number(event.target.value))}
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t px-4 py-2">
              <ControlGroup label="Days">
                <ToggleChip
                  active={!comparing}
                  onClick={() => setDates((current) => current.slice(0, 1))}
                >
                  One
                </ToggleChip>
                <ToggleChip
                  active={comparing}
                  onClick={() =>
                    setDates((current) =>
                      current.length > 1
                        ? current
                        : [
                            current[0] ?? MIN_DATE,
                            counterpartDate(current[0] ?? MIN_DATE),
                          ],
                    )
                  }
                >
                  Compare
                </ToggleChip>
              </ControlGroup>
              <ControlGroup label="Region">
                {REGIONS.map((region) => (
                  <ToggleChip
                    key={region.key}
                    active={activeRegion?.key === region.key}
                    onClick={() => setBbox(region.bbox)}
                  >
                    {region.label}
                  </ToggleChip>
                ))}
                {!activeRegion && bbox ? (
                  <ToggleChip active onClick={() => undefined}>
                    Custom
                  </ToggleChip>
                ) : null}
              </ControlGroup>
              <ControlGroup label="View">
                <ToggleChip active={!globe} onClick={() => setGlobe(false)}>
                  Flat
                </ToggleChip>
                <ToggleChip active={globe} onClick={() => setGlobe(true)}>
                  Globe
                </ToggleChip>
              </ControlGroup>
              <ControlGroup label="Day length">
                {DURATIONS.map((seconds) => (
                  <ToggleChip
                    key={seconds}
                    active={durationSec === seconds}
                    onClick={() => setDurationSec(seconds)}
                  >
                    {seconds}s
                  </ToggleChip>
                ))}
              </ControlGroup>
            </div>

            <p className="text-muted-foreground border-t px-4 py-2 text-[11px]">
              {title} · positions interpolated origin→destination · drag /
              scroll the maps to explore
            </p>
          </>
        }
      </CardContent>
    </Card>
  );
}

function ControlGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
        {label}
      </span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

function ToggleChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "bg-secondary text-foreground rounded px-2 py-0.5 text-[11px] font-medium"
          : "text-muted-foreground hover:text-foreground rounded px-2 py-0.5 text-[11px] transition-colors"
      }
    >
      {children}
    </button>
  );
}

interface SwarmPanelProps {
  panelId: string;
  date: string;
  onDateChange: (value: string) => void;
  bbox: number[] | null;
  globe: boolean;
  limit: number;
  register: (panelId: string, handle: PanelHandle | null) => void;
}

interface TrackArrays {
  n: number;
  t0: Int32Array;
  t1: Int32Array;
  oLon: Float32Array;
  oLat: Float32Array;
  dLon: Float32Array;
  dLat: Float32Array;
}

function SwarmPanel({
  panelId,
  date,
  onDateChange,
  bbox,
  globe,
  limit,
  register,
}: SwarmPanelProps) {
  // Each panel owns its fetch, so changing this panel's day refetches this
  // panel alone — the neighbour keeps its data, its map and its animation.
  const { rows, error, loading } = useQuery<SwarmDay>("/api/flight-swarm", {
    dates: [date],
    bbox,
    limit,
  });
  const tracks = rows?.[0]?.tracks ?? null;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<MapRef | null>(null);
  const counterRef = useRef<HTMLSpanElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const movingRef = useRef(false);
  const lastSimRef = useRef(0);
  const [mapReady, setMapReady] = useState(false);
  const projectedRef = useRef<{
    ox: Float32Array;
    oy: Float32Array;
    dx: Float32Array;
    dy: Float32Array;
  } | null>(null);

  // Tuple soup → structure-of-arrays, once per payload. The destination
  // longitude is dateline-unwrapped here (HNL→NRT becomes -155 → -221) so
  // both render paths interpolate the short way across the Pacific.
  const arrays = useMemo<TrackArrays | null>(() => {
    if (!tracks) return null;
    const n = tracks.length;
    const t0 = new Int32Array(n);
    const t1 = new Int32Array(n);
    const oLon = new Float32Array(n);
    const oLat = new Float32Array(n);
    const dLon = new Float32Array(n);
    const dLat = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const track = tracks[i];
      if (!track) continue;
      t0[i] = track[0] ?? 0;
      t1[i] = track[1] ?? 0;
      const from = track[2] ?? 0;
      let to = track[4] ?? 0;
      if (to - from > 180) to -= 360;
      else if (to - from < -180) to += 360;
      oLon[i] = from;
      oLat[i] = track[3] ?? 0;
      dLon[i] = to;
      dLat[i] = track[5] ?? 0;
    }
    return { n, t0, t1, oLon, oLat, dLon, dLat };
  }, [tracks]);
  const arraysRef = useRef<TrackArrays | null>(null);
  useEffect(() => {
    arraysRef.current = arrays;
  }, [arrays]);

  /** Size the backing store to the container × devicePixelRatio. */
  const sizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxRef.current = ctx;
    sizeRef.current = { w, h };
  }, []);

  /**
   * Fast-path precompute: project every endpoint to CSS pixels for the
   * current (idle) mercator camera, so a frame is a lerp and a fillRect.
   * Skipped on the globe, whose projection the direct path asks the map for.
   */
  const projectEndpoints = useCallback(() => {
    const map = mapRef.current?.getMap();
    const data = arraysRef.current;
    if (!map || !data || globe) return;

    const { n, oLon, oLat, dLon, dLat } = data;
    const ox = new Float32Array(n);
    const oy = new Float32Array(n);
    const dx = new Float32Array(n);
    const dy = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = map.project([oLon[i] ?? 0, oLat[i] ?? 0]);
      // The unwrapped destination longitude may exceed ±180; mercator
      // projects it into the adjacent world copy, which is exactly right.
      const d = map.project([dLon[i] ?? 0, dLat[i] ?? 0]);
      if (
        !Number.isFinite(o.x) ||
        !Number.isFinite(o.y) ||
        !Number.isFinite(d.x) ||
        !Number.isFinite(d.y)
      ) {
        ox[i] = oy[i] = dx[i] = dy[i] = -9999;
        continue;
      }
      ox[i] = o.x;
      oy[i] = o.y;
      dx[i] = d.x;
      dy[i] = d.y;
    }
    projectedRef.current = { ox, oy, dx, dy };
  }, [globe]);

  const draw = useCallback(
    (simSeconds: number) => {
      lastSimRef.current = simSeconds;
      const ctx = ctxRef.current;
      const data = arraysRef.current;
      const map = mapRef.current?.getMap();
      if (!ctx || !data || !map) return;
      const { w, h } = sizeRef.current;

      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = TRAIL_FADE;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = DOT_COLOR;

      const { t0, t1 } = data;
      let airborne = 0;

      const direct = globe || movingRef.current || !projectedRef.current;
      if (direct) {
        // Project only what is airborne right now, straight through the
        // map's live camera — correct on the globe and mid-gesture alike.
        const { oLon, oLat, dLon, dLat } = data;
        const center = map.getCenter();
        const sinLatC = Math.sin(center.lat * D2R);
        const cosLatC = Math.cos(center.lat * D2R);
        for (let i = 0; i < t0.length; i++) {
          const start = t0[i] ?? 0;
          const end = t1[i] ?? 0;
          if (simSeconds < start || simSeconds > end || end <= start) continue;
          airborne++;
          const p = (simSeconds - start) / (end - start);
          const fromLon = oLon[i] ?? 0;
          const lat = (oLat[i] ?? 0) + ((dLat[i] ?? 0) - (oLat[i] ?? 0)) * p;
          let lon = fromLon + ((dLon[i] ?? 0) - fromLon) * p;
          if (lon > 180) lon -= 360;
          else if (lon < -180) lon += 360;
          if (globe) {
            // Cull the far hemisphere: past the horizon, project() folds
            // points back inside the visible disc.
            const latR = lat * D2R;
            const cosAngle =
              sinLatC * Math.sin(latR) +
              cosLatC * Math.cos(latR) * Math.cos((lon - center.lng) * D2R);
            if (cosAngle < HORIZON_COS) continue;
          }
          const pt = map.project([lon, lat]);
          const x = pt.x;
          const y = pt.y;
          if (x < -2 || y < -2 || x > w + 2 || y > h + 2) continue;
          ctx.fillRect(x - 1, y - 1, 2, 2);
        }
      } else {
        const px = projectedRef.current;
        if (!px) return;
        const { ox, oy, dx, dy } = px;
        for (let i = 0; i < t0.length; i++) {
          const start = t0[i] ?? 0;
          const end = t1[i] ?? 0;
          if (simSeconds < start || simSeconds > end || end <= start) continue;
          airborne++;
          const p = (simSeconds - start) / (end - start);
          const fromX = ox[i] ?? 0;
          const fromY = oy[i] ?? 0;
          const x = fromX + ((dx[i] ?? 0) - fromX) * p;
          const y = fromY + ((dy[i] ?? 0) - fromY) * p;
          if (x < -2 || y < -2 || x > w + 2 || y > h + 2) continue;
          ctx.fillRect(x - 1, y - 1, 2, 2);
        }
      }

      if (counterRef.current) {
        counterRef.current.textContent = airborne.toLocaleString("en-US");
      }
      if (timeRef.current) {
        timeRef.current.textContent = formatClock(simSeconds);
      }
    },
    [globe],
  );

  const clear = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, sizeRef.current.w, sizeRef.current.h);
  }, []);

  // Wire everything once both the payload and the map are ready: size the
  // canvas, precompute the fast path, hand the parent a draw handle, and
  // keep the overlay honest through user gestures — trails are screen-space,
  // so they reset while the camera moves, and the fast path re-projects when
  // it settles.
  useEffect(() => {
    if (!arrays || !mapReady || !mapRef.current) return;
    sizeCanvas();
    projectedRef.current = null;
    projectEndpoints();
    clear();
    register(panelId, { draw, clear });

    const map = mapRef.current.getMap();
    const onResize = () => {
      sizeCanvas();
      projectEndpoints();
      draw(lastSimRef.current);
    };
    const onMove = () => {
      movingRef.current = true;
      clear();
      draw(lastSimRef.current);
    };
    const onMoveEnd = () => {
      movingRef.current = false;
      projectEndpoints();
      draw(lastSimRef.current);
    };
    map.on("resize", onResize);
    map.on("move", onMove);
    map.on("moveend", onMoveEnd);
    return () => {
      map.off("resize", onResize);
      map.off("move", onMove);
      map.off("moveend", onMoveEnd);
      register(panelId, null);
    };
  }, [
    arrays,
    mapReady,
    panelId,
    sizeCanvas,
    projectEndpoints,
    draw,
    clear,
    register,
  ]);

  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  const initialViewState = bbox
    ? {
        bounds: [
          [bbox[2] ?? -180, bbox[0] ?? -60],
          [bbox[3] ?? 180, bbox[1] ?? 75],
        ] as [[number, number], [number, number]],
        fitBoundsOptions: { padding: 16 },
      }
    : globe
      ? GLOBE_VIEW
      : WORLD_VIEW;

  return (
    <div className="bg-background">
      <div className="flex items-baseline justify-between gap-2 border-b px-3 py-2">
        {/* The date itself is the picker trigger: the shadcn calendar opens
            anchored to it, themed and clamped to the dataset window. */}
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            title="Change day"
            className="hover:text-sky-300 cursor-pointer font-mono text-xs transition-colors sm:text-sm"
          >
            {formatDay(date)}{" "}
            <span aria-hidden className="text-muted-foreground">
              ▾
            </span>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-0">
            <Calendar
              mode="single"
              selected={toLocalDate(date)}
              defaultMonth={toLocalDate(date)}
              startMonth={toLocalDate(MIN_DATE)}
              endMonth={toLocalDate(MAX_DATE)}
              disabled={[
                { before: toLocalDate(MIN_DATE) },
                { after: toLocalDate(MAX_DATE) },
              ]}
              onSelect={(selected) => {
                if (!selected) return;
                onDateChange(toIsoDate(selected));
                setPickerOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
        <span className="flex items-baseline gap-3">
          <span className="text-muted-foreground font-mono text-[10px] tabular-nums">
            {tracks ? `${tracks.length.toLocaleString("en-US")} flights` : ""}
          </span>
          <span
            ref={timeRef}
            className="font-mono text-xs font-semibold tabular-nums sm:text-sm"
          >
            00:00 UTC
          </span>
        </span>
      </div>
      <div className="relative h-[380px] w-full">
        {!token ? (
          <p className="text-muted-foreground p-4 text-sm">
            NEXT_PUBLIC_MAPBOX_TOKEN is not set — the map cannot render.
          </p>
        ) : (
          <>
            <Map
              ref={mapRef}
              mapboxAccessToken={token}
              initialViewState={initialViewState}
              mapStyle="mapbox://styles/mapbox/dark-v11"
              style={{ width: "100%", height: "100%" }}
              // Explicit either way: the flat mode must never fall back to GL
              // JS v3's globe default, and the globe mode opts into it.
              projection={globe ? "globe" : "mercator"}
              onLoad={() => setMapReady(true)}
            />
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
            {/* Overlays, not branches: the map stays mounted through a
                refetch, so swapping this panel's day never flashes it. */}
            {loading ? (
              <Skeleton className="absolute inset-0 opacity-70" />
            ) : null}
            {error ? (
              <p className="text-destructive bg-background/80 absolute inset-x-0 top-0 p-3 text-xs backdrop-blur">
                {error}
              </p>
            ) : null}
          </>
        )}
      </div>
      <div className="flex items-baseline justify-between border-t px-3 py-2">
        <span className="text-muted-foreground text-[10px] tracking-widest uppercase">
          Airborne flights
        </span>
        <span
          ref={counterRef}
          className="font-mono text-xl tabular-nums text-sky-300"
        >
          0
        </span>
      </div>
    </div>
  );
}
