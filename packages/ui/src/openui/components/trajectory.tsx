"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { Pause, Play, Video } from "lucide-react";
import {
  MercatorCoordinate,
  type ExpressionSpecification,
  type LineLayerSpecification,
  type SymbolLayerSpecification,
} from "mapbox-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import Map, {
  Layer,
  Source,
  type MapEvent,
  type MapMouseEvent,
  type MapRef,
} from "react-map-gl/mapbox";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";

import { Card, CardContent } from "@repo/ui/components/card";
import { ChartContainer, type ChartConfig } from "@repo/ui/components/chart";
import { Skeleton } from "@repo/ui/components/skeleton";
import {
  chaseCamera,
  chaseFreeCamera,
  easeInOutQuad,
  type ChaseTarget,
} from "@repo/ui/openui/chase-camera";
import {
  interpolateAltitude,
  interpolatePosition,
  isEventLive,
  PLAYBACK_SPEEDS,
  progressFraction,
  seekTarget,
  type PlaybackSpeed,
} from "@repo/ui/openui/playback";
import { addPlaneImage, PLANE_IMAGE_ID } from "@repo/ui/openui/plane-icon";
import {
  curveSpanCoordinates,
  elevatedCurve,
  ELEVATION_SAMPLES,
  type ElevationPoint,
} from "@repo/ui/openui/spline";
import { usePlayback } from "@repo/ui/openui/use-playback";
import { useQuery } from "@repo/ui/openui/use-query";

import "mapbox-gl/dist/mapbox-gl.css";

/**
 * The three kinematic detectors, mirrored from `@repo/db`'s `EVENT_KINDS`.
 *
 * Restated rather than imported: `@repo/ui` deliberately does not depend on
 * the database package — the whole point of the OpenUI boundary is that a
 * component knows the *shape* of a payload, not where it came from. The
 * contract test in `packages/db` is what keeps the two lists in step.
 */
export const TRAJECTORY_EVENT_KINDS = [
  "orbit",
  "vertical_rate",
  "sharp_turn",
] as const;

type EventKind = (typeof TRAJECTORY_EVENT_KINDS)[number];

export interface TrajectoryProps {
  title: string;
  icao24: string;
  /**
   * Resolve the interval from the observations: the aircraft's current flight,
   * bounded by an observed takeoff/landing where there is one and by the edge
   * of coverage where there is not. Mutually exclusive with `from`/`to`.
   */
  segment?: "current-flight" | null;
  /** ISO 8601 start. Required unless `segment` is given. */
  from?: string | null;
  /** ISO 8601 end. Required unless `segment` is given. */
  to?: string | null;
  /** Event kind to emphasise; the others stay drawn but recede. */
  highlight?: EventKind | null;
}

/**
 * What `/api/trajectory` returns beside the rows.
 *
 * The boundary causes are present only in segment mode, and they exist because
 * a derived segment ends for five different reasons of which only one is a
 * landing (ADR-0009). Render the cause, never an assumed arrival.
 */
interface TrajectoryMeta {
  resolvedFrom: string;
  resolvedTo: string;
  startCause?:
    "takeoff" | "entered-coverage" | "coverage-gap" | "retention-start";
  endCause?: "landing" | "left-coverage" | "coverage-gap" | "airborne";
  /**
   * The two causes already phrased as a sentence, e.g. "Takeoff observed
   * 14:02Z → still airborne". Composed server-side so the wording and the
   * enum cannot drift, and so `@repo/ui` need not know the rules behind it.
   */
  boundaryNote?: string;
}

/** One State Vector, as `/api/trajectory` returns it. */
interface TrajectoryRow {
  ts: number;
  lon: number;
  lat: number;
  baro_altitude: number | null;
  velocity: number | null;
  heading: number | null;
  vertical_rate: number | null;
  on_ground: 0 | 1;
}

/** One Event, as `/api/flight-events` returns it. */
interface EventRow {
  event_id: string;
  icao24: string;
  callsign: string;
  kind: EventKind;
  started_at: number;
  ended_at: number;
  magnitude: number;
  lon: number;
  lat: number;
  alt_m: number | null;
  points: number;
}

const KIND_COLOR: Record<EventKind, string> = {
  orbit: "#f59e0b",
  vertical_rate: "#a78bfa",
  sharp_turn: "#fb7185",
};

const KIND_LABEL: Record<EventKind, string> = {
  orbit: "Orbit",
  vertical_rate: "Vertical rate",
  sharp_turn: "Sharp turn",
};

/** See MAGNITUDE_UNITS in `@repo/db` — a magnitude without its unit is a number with no meaning. */
const KIND_UNIT: Record<EventKind, string> = {
  orbit: "°/min",
  vertical_rate: "m/s",
  sharp_turn: "°/s",
};

const PATH_COLOR = "#38bdf8";

/**
 * The cinematic (chase-cam) camera pose and transition timings.
 *
 * Pitch is high but under Mapbox's 85° ceiling so the horizon and sky stay in
 * frame. The entry eases over `ENTER_MS`; the per-frame follow only takes over
 * *after* that, guarded by a ref, so the eased pitch-up is never fought by a
 * jumpTo landing mid-transition.
 */
const CHASE_ZOOM = 13.5;
const CHASE_PITCH = 72;
const ENTER_MS = 1600;
const EXIT_MS = 1100;
/**
 * Ground exaggeration for the DEM. The draped fallback keeps 1.4 (US training
 * terrain gets visible relief without cartoonishness); altitude mode drops to
 * 1.0 so the ground and the true-metre flight path share one honest vertical
 * ruler — a jet at 3,000 m over hills stretched 1.4× would read as too low.
 * See ADR-0008.
 */
const TERRAIN_EXAGGERATION = 1.4;
const ALTITUDE_TERRAIN_EXAGGERATION = 1.0;
/** Id of the raster-DEM source that feeds `setTerrain`. Declared once, referenced imperatively. */
const TERRAIN_DEM_ID = "mapbox-dem";

/**
 * Minimum non-null `baro_altitude` fraction before the cinematic path leaves the
 * ground. Below it, interpolating a whole profile would be invention, so the
 * track stays draped (ADR-0008). The original demo subject was ~70% null and
 * correctly stays flat; a well-covered track like SCARY81 clears this easily.
 */
const ALTITUDE_COVERAGE_GATE = 0.6;

/** Horizontal distance the chase eye rides behind the aircraft, metres. */
const CHASE_BEHIND_METERS = 1800;
/** How far above the aircraft's own altitude the chase eye sits, metres. */
const CHASE_HEIGHT_METERS = 700;

/**
 * The Mapbox `line-z-offset` expression that reads a feature's own 128-sample
 * altitude grid. `line-progress` is fractional distance along the line, so the
 * grid — resampled by distance in `elevatedCurve` — is indexed by it directly.
 * One expression serves both the full path and each lit Event span; each
 * feature brings its own `zSamples`, so a highlighted arc rides its own segment
 * of the ribbon rather than the ground.
 */
const LINE_Z_OFFSET: ExpressionSpecification = [
  "at-interpolated",
  ["*", ["line-progress"], ELEVATION_SAMPLES - 1],
  ["array", "number", ELEVATION_SAMPLES, ["get", "zSamples"]],
];

const chartConfig = {
  altitude: { label: "Altitude", color: PATH_COLOR },
} satisfies ChartConfig;

/**
 * The profile's plot geometry, shared by the chart and the playback cursor.
 *
 * The cursor is an overlay rather than a `ReferenceLine`, so it has to know
 * where recharts put the plot area. Held here as constants because they are
 * the same numbers in both places — if the chart's axis width or margin
 * changes and this does not, the cursor drifts away from the data it points
 * at, which is precisely the disagreement replay must not have.
 */
const Y_AXIS_WIDTH = 64;
const CHART_MARGIN = { top: 8, right: 12, bottom: 0, left: 0 } as const;
/** Default recharts XAxis height — the band below the plot that the cursor must not cross. */
const X_AXIS_HEIGHT = 30;

/** UTC clock time — the Window is stated in UTC everywhere else, and a local-time axis would silently disagree with it. */
function formatClock(epochSeconds: number) {
  return new Date(epochSeconds * 1000).toISOString().slice(11, 16);
}

/**
 * The bounding box of the drawn path, as Mapbox wants it.
 *
 * Returned as `null` rather than a default view for an empty path: an empty
 * result must be said out loud, not framed over the middle of the country as
 * though the aircraft were there.
 */
function pathBounds(
  rows: TrajectoryRow[],
): [[number, number], [number, number]] | null {
  if (rows.length === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const row of rows) {
    if (row.lon < west) west = row.lon;
    if (row.lon > east) east = row.lon;
    if (row.lat < south) south = row.lat;
    if (row.lat > north) north = row.lat;
  }
  // A stationary aircraft collapses the box to a point, which Mapbox cannot
  // fit. Pad it into something with area rather than letting fitBounds throw.
  if (west === east) {
    west -= 0.01;
    east += 0.01;
  }
  if (south === north) {
    south -= 0.01;
    north += 0.01;
  }
  return [
    [west, south],
    [east, north],
  ];
}

/**
 * One aircraft's flown path, with the Events the detectors found on it.
 *
 * Two views of the same interval: the ground track on the map, and altitude
 * against time beneath it. Every Event is marked in **both**, so a turn on the
 * map and the altitude it happened at are visibly the same moment — hovering
 * either marker lights up its twin.
 *
 * The agent supplies an address and an interval; both reads happen here, over
 * exactly the same interval, so the markers can never annotate a span the path
 * does not cover.
 */
export function Trajectory({ props }: ComponentRenderProps<TrajectoryProps>) {
  const [activeEvent, setActiveEvent] = useState<string | null>(null);
  // Whether the aircraft image actually registered. Drives the choice between
  // the icon and the glyph — asserted, never assumed, because the failure this
  // guards against is invisible: a symbol layer with no image draws nothing.
  const [planeReady, setPlaneReady] = useState(false);

  // The chase-cam mode. Off is the proven 2D top-down replay, untouched; on
  // tilts the camera behind the aircraft over 3D terrain — same dark basemap,
  // so entering is a single light camera move, not a style reload.
  const [cinematic, setCinematic] = useState(false);

  // The raw mapbox-gl instance, for the imperative camera work `easeTo`/
  // `jumpTo`/`setTerrain` need — react-map-gl's declarative props cannot drive
  // a per-frame follow.
  const mapRef = useRef<MapRef>(null);
  // Set true only once the entry transition has finished, so the per-frame
  // follow (below) does not jumpTo into the middle of the eased pitch-up and
  // tear the camera. A ref, not state: it gates a frame-rate effect and must
  // not itself trigger renders.
  const followReady = useRef(false);

  // Torn down on unmount so a Trajectory that disappears mid-drag does not
  // leave window listeners behind — the same class of leak as an orphaned
  // frame request, just quieter. Declared here, above every early return, so
  // the hook order cannot change between renders.
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);

  const request =
    props.segment != null
      ? { icao24: props.icao24, segment: props.segment }
      : { icao24: props.icao24, from: props.from, to: props.to };

  const {
    rows: vectors,
    error,
    loading,
    notice,
    meta,
  } = useQuery<TrajectoryRow>("/api/trajectory", request);

  // The interval actually read, always echoed by the endpoint. In segment mode
  // it is the only place it can be learned; in interval mode it is what was
  // asked for. Either way it is the single source of truth, so the path and
  // the Events can never end up describing different windows.
  const resolved = meta as TrajectoryMeta | null;

  // A second read rather than one joined payload: the Events are a different
  // grain (a handful of intervals, not thousands of points) and they are
  // useful on their own. Failing to load them must not take the path down
  // with them, so their error is reported beside the path, not instead of it.
  // It waits for the resolved window rather than guessing one — Events are
  // decoration, so a round-trip's delay costs nothing visible.
  const { rows: events, error: eventsError } = useQuery<EventRow>(
    "/api/flight-events",
    resolved
      ? {
          icao24: props.icao24,
          from: resolved.resolvedFrom,
          to: resolved.resolvedTo,
        }
      : null,
  );

  // Memoised rather than `?? []`, so a fresh empty array does not re-key every
  // downstream useMemo on each render.
  const path = useMemo(() => vectors ?? [], [vectors]);
  const eventRows = useMemo(() => events ?? [], [events]);

  // The path lifted to true altitude, plus the coverage that decides whether it
  // is allowed to. `alt` is the third interpolated coordinate; `coverage` gates
  // the whole 3D story (ADR-0008). Computed once here and reused by the path
  // geometry, the lit spans and the coverage note.
  const elevated = useMemo(
    () =>
      elevatedCurve(
        path.map<ElevationPoint>((row) => ({
          ts: row.ts,
          lon: row.lon,
          lat: row.lat,
          alt: row.baro_altitude,
        })),
      ),
    [path],
  );
  const altitudeMode =
    path.length > 1 && elevated.coverage >= ALTITUDE_COVERAGE_GATE;

  const pathGeojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          // The altitude grid rides on the feature so the layer's shared
          // line-z-offset expression can read it; inert unless the layer is in
          // altitude mode. Coordinates are curveCoordinates' exact output.
          properties: { zSamples: elevated.zSamples },
          geometry: {
            type: "LineString" as const,
            // Tessellated through every observed vector, never past one — see
            // spline.ts. The marker walks this same curve.
            coordinates: elevated.coordinates,
          },
        },
      ],
    }),
    [elevated],
  );

  // The playable span is the path's own extent, not the requested interval:
  // asking for five hours and receiving forty minutes of coverage must replay
  // the forty minutes, not sit still through four hours of nothing.
  const start = path[0]?.ts ?? 0;
  const end = path[path.length - 1]?.ts ?? 0;
  const { clock, playing, speed, toggle, setSpeed, seek } = usePlayback(
    start,
    end,
  );

  const marker = useMemo(() => interpolatePosition(path, clock), [path, clock]);

  // The marker's own altitude at the clock, so the plane and the chase eye ride
  // the same height the ribbon is drawn at. Only meaningful in altitude mode;
  // computed alongside the position so the two cannot disagree about the frame.
  const markerAlt = useMemo(
    () => interpolateAltitude(path, clock),
    [path, clock],
  );

  // The position the camera frames when replay has not started (or the marker
  // is momentarily null): the first observed vector, facing the second.
  const chaseAnchor: ChaseTarget | null = useMemo(() => {
    if (marker) return marker;
    const first = path[0];
    if (!first) return null;
    const next = path[1];
    return {
      lon: first.lon,
      lat: first.lat,
      bearing: next
        ? (Math.atan2(next.lon - first.lon, next.lat - first.lat) * 180) /
          Math.PI
        : 0,
    };
  }, [marker, path]);

  // Enter/exit the chase cam. Same dark basemap in both modes, so there is no
  // style reload to work around: the camera eases directly here. Enter raises
  // terrain and flies into the chase pose; exit drops the tilt, refits the
  // whole path and pulls the terrain back down.
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;

    if (cinematic) {
      if (!chaseAnchor) return;
      followReady.current = false;
      // True-scale ground in altitude mode so it shares one ruler with the
      // real-metre path; the exaggerated relief stays with the draped fallback.
      map.setTerrain({
        source: TERRAIN_DEM_ID,
        exaggeration: altitudeMode
          ? ALTITUDE_TERRAIN_EXAGGERATION
          : TERRAIN_EXAGGERATION,
      });
      map.easeTo({
        ...chaseCamera(chaseAnchor, { zoom: CHASE_ZOOM, pitch: CHASE_PITCH }),
        duration: ENTER_MS,
        easing: easeInOutQuad,
      });
      // Playing is what makes it cinematic — a paused chase over a still marker
      // is just a tilted map. Start replay from the top if it is not running.
      if (!playing) toggle();
      const handoff = setTimeout(() => {
        followReady.current = true;
      }, ENTER_MS + 50);
      return () => clearTimeout(handoff);
    }

    // Exit: drop back to the top-down pose and refit the whole path, then
    // remove terrain once the tilt is gone so the ground does not visibly
    // deflate under a still-pitched camera.
    followReady.current = false;
    map.easeTo({
      pitch: 0,
      bearing: 0,
      duration: EXIT_MS,
      easing: easeInOutQuad,
    });
    const currentBounds = pathBounds(path);
    if (currentBounds) {
      map.fitBounds(currentBounds, { padding: 48, duration: EXIT_MS });
    }
    const clear = setTimeout(() => map.setTerrain(null), EXIT_MS + 50);
    return () => clearTimeout(clear);
    // chaseAnchor is intentionally excluded: this fires on the *mode* switch,
    // not on every frame. The per-frame follow below owns tracking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cinematic]);

  // The follow. Runs each frame the marker moves, but only takes the wheel once
  // the entry transition has handed off — before that, `easeTo` owns the
  // camera and a jumpTo here would fight it.
  //
  // Two follows, one per mode. Draped mode keeps the proven terrain-relative
  // `jumpTo` chase. Altitude mode cannot use it — `jumpTo` derives eye height
  // from zoom over the centre's *ground*, so it can only ever look at the dirt,
  // never sit level with a 3 km orbit. It drives the free camera instead: the
  // eye placed behind and above the plane, aimed at the plane *at its altitude*
  // (the third argument `lookAtPoint` takes). See ADR-0008 and chase-camera.ts.
  useEffect(() => {
    if (!cinematic || !followReady.current || !marker) return;
    const map = mapRef.current?.getMap();
    if (!map) return;

    if (altitudeMode) {
      const pose = chaseFreeCamera(
        { ...marker, alt: markerAlt ?? 0 },
        {
          behindMeters: CHASE_BEHIND_METERS,
          heightMeters: CHASE_HEIGHT_METERS,
        },
      );
      const camera = map.getFreeCameraOptions();
      camera.position = MercatorCoordinate.fromLngLat(
        [pose.eye.lng, pose.eye.lat],
        pose.eye.altitude,
      );
      camera.lookAtPoint(
        [pose.lookAt.lng, pose.lookAt.lat],
        undefined,
        pose.lookAt.altitude,
      );
      map.setFreeCameraOptions(camera);
      return;
    }

    map.jumpTo(chaseCamera(marker, { zoom: CHASE_ZOOM, pitch: CHASE_PITCH }));
  }, [cinematic, marker, markerAlt, altitudeMode]);

  const markerGeojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: marker
        ? [
            {
              type: "Feature" as const,
              geometry: {
                type: "Point" as const,
                coordinates: [marker.lon, marker.lat],
              },
              // `alt` lifts the plane onto its own ribbon via symbol-z-offset;
              // inert unless the marker layer is in altitude mode.
              properties: { bearing: marker.bearing, alt: markerAlt ?? 0 },
            },
          ]
        : [],
    }),
    [marker, markerAlt],
  );

  // An Event is lit while playback is inside it. Hover is the same channel, so
  // a hovered marker and a passed-through one cannot disagree about what
  // "highlighted" means.
  //
  // Collapsed to a sorted key first: this recomputes every frame, but the key
  // only *changes* when the lit set really changes, which is a few times per
  // replay. Everything downstream — the GeoJSON handed to Mapbox, the memoised
  // chart — then re-renders on those few transitions instead of sixty times a
  // second.
  const litKey = useMemo(() => {
    const ids = eventRows
      .filter((event) => isEventLive(event, clock))
      .map((event) => event.event_id);
    if (activeEvent) ids.push(activeEvent);
    return [...new Set(ids)].sort().join(",");
  }, [eventRows, activeEvent, clock]);

  const litEvents = useMemo(
    () => new Set(litKey === "" ? [] : litKey.split(",")),
    [litKey],
  );

  const eventsGeojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: eventRows.map((event) => ({
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [event.lon, event.lat],
        },
        properties: {
          event_id: event.event_id,
          kind: event.kind,
          color: KIND_COLOR[event.kind],
          // Emphasis is a dimming of the rest, not a hiding: an unhighlighted
          // Event still happened, and removing it would misreport the flight.
          faded:
            props.highlight != null && event.kind !== props.highlight ? 1 : 0,
          active: litEvents.has(event.event_id) ? 1 : 0,
        },
      })),
    }),
    [eventRows, props.highlight, litEvents],
  );

  // The slice of the flown path each lit Event actually covers, so hovering (or
  // playing through) an Event lights the very arc it summarises: an orbit's
  // loops glow around its centroid, a sharp turn's bank lights up, a climb's leg
  // draws in. This is what turns the marker from an assertion into evidence —
  // the dot stops looking arbitrary because you can see what it is marking.
  //
  // Keyed off `litEvents`, the same set the dots and the altitude chart use, so
  // the highlighted arc can never disagree with which Event is lit. The span is
  // clamped to the drawn path by `curveSpanCoordinates` itself: an orbit that
  // began before this window lights only its visible loops.
  //
  // In altitude mode each span is elevated on its own vector slice, so the glow
  // rides the ribbon rather than the ground under it — its `zSamples` is indexed
  // by the span's own line-progress, self-consistent at the seams with the main
  // path to sub-metre precision.
  const litSpansGeojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: eventRows
        .filter((event) => litEvents.has(event.event_id))
        .map((event) => {
          if (altitudeMode) {
            const slice = path
              .filter(
                (row) => row.ts >= event.started_at && row.ts <= event.ended_at,
              )
              .map<ElevationPoint>((row) => ({
                ts: row.ts,
                lon: row.lon,
                lat: row.lat,
                alt: row.baro_altitude,
              }));
            const span = elevatedCurve(slice);
            return {
              type: "Feature" as const,
              geometry: {
                type: "LineString" as const,
                coordinates: span.coordinates,
              },
              properties: {
                color: KIND_COLOR[event.kind],
                zSamples: span.zSamples,
              },
            };
          }
          return {
            type: "Feature" as const,
            geometry: {
              type: "LineString" as const,
              coordinates: curveSpanCoordinates(
                path,
                event.started_at,
                event.ended_at,
              ),
            },
            properties: {
              color: KIND_COLOR[event.kind],
              zSamples: [] as number[],
            },
          };
        })
        // A single-vector (or off-path) span has nothing drawable to light; drop
        // it rather than emitting a degenerate one-point LineString.
        .filter((feature) => feature.geometry.coordinates.length >= 2),
    }),
    [eventRows, litEvents, path, altitudeMode],
  );

  // Recharts needs a numeric x. Epoch milliseconds keeps the axis linear in
  // real time, so the ~25 s sampling gaps show as gaps rather than being
  // evenly spaced by index.
  const profile = useMemo(
    () =>
      path.map((row) => ({
        t: row.ts * 1000,
        // null, not 0: baro_altitude is ~8% absent in the Window, and 0 m is a
        // real altitude. `connectNulls` stays off so these read as gaps.
        altitude: row.baro_altitude,
      })),
    [path],
  );

  const altitudeAt = useMemo(() => {
    const known = profile.filter((point) => point.altitude != null);
    return (epochSeconds: number): number | null => {
      let nearest: (typeof known)[number] | undefined;
      let bestGap = Infinity;
      for (const point of known) {
        const gap = Math.abs(point.t - epochSeconds * 1000);
        if (gap < bestGap) {
          bestGap = gap;
          nearest = point;
        }
      }
      // 60 s: beyond about two sampling intervals the nearest known altitude
      // is a guess, and the profile marker falls back to a vertical line that
      // claims a time but no height.
      return nearest && bestGap <= 60_000 ? nearest.altitude : null;
    };
  }, [profile]);

  /**
   * The profile, memoised into a stable element so replay does not reconcile
   * it sixty times a second.
   *
   * Recharts redraws several hundred points and every reference marker on each
   * render. Returning the same element reference lets React skip the whole
   * subtree, which is why the playback cursor is an overlay positioned from
   * PLOT_INSET rather than another `ReferenceLine` inside the chart — a cursor
   * living in here would drag the chart back into the frame loop.
   */
  const chart = useMemo(
    () => (
      <ChartContainer config={chartConfig} className="h-[160px] w-full">
        <LineChart data={profile} margin={CHART_MARGIN}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            scale="time"
            tickLine={false}
            axisLine={false}
            tickFormatter={(value: number) => formatClock(value / 1000)}
            fontSize={11}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            // Wide enough for a five-figure altitude with its separator. Too
            // narrow and recharts clips the label from the left, turning
            // 25,000 m into a plausible-looking 5,000 m.
            width={Y_AXIS_WIDTH}
            fontSize={11}
            tickFormatter={(value: number) =>
              `${Math.round(value).toLocaleString()} m`
            }
          />
          <Line
            dataKey="altitude"
            type="linear"
            stroke={PATH_COLOR}
            strokeWidth={2}
            // Dots, not just the line. At ~70% null altitudes most known
            // samples have no non-null neighbour to draw a segment to, and a
            // line-only profile renders them as nothing at all — a reading the
            // aircraft did report, shown as absent.
            dot={{ r: 1.5, fill: PATH_COLOR, stroke: "none" }}
            isAnimationActive={false}
            // Gaps stay gaps. Bridging them would draw an altitude the
            // aircraft never reported.
            connectNulls={false}
          />
          {eventRows.map((event) => {
            const altitude = event.alt_m ?? altitudeAt(event.started_at);
            const lit = litEvents.has(event.event_id);
            const faded =
              props.highlight != null && event.kind !== props.highlight;
            const color = KIND_COLOR[event.kind];
            // No altitude to place it at, so the marker claims only the time it
            // does know — a full-height line, not a dot parked at zero.
            return altitude == null ? (
              <ReferenceLine
                key={event.event_id}
                x={event.started_at * 1000}
                stroke={color}
                strokeDasharray="2 3"
                strokeOpacity={faded ? 0.25 : lit ? 1 : 0.6}
                onMouseEnter={() => setActiveEvent(event.event_id)}
                onMouseLeave={() => setActiveEvent(null)}
                onClick={() => setActiveEvent(event.event_id)}
              />
            ) : (
              <ReferenceDot
                key={event.event_id}
                x={event.started_at * 1000}
                y={altitude}
                r={lit ? 7 : 4}
                fill={color}
                fillOpacity={faded ? 0.3 : 0.95}
                stroke="#0b1220"
                strokeWidth={1.5}
                onMouseEnter={() => setActiveEvent(event.event_id)}
                onMouseLeave={() => setActiveEvent(null)}
                onClick={() => setActiveEvent(event.event_id)}
              />
            );
          })}
        </LineChart>
      </ChartContainer>
    ),
    [profile, eventRows, litEvents, props.highlight, altitudeAt],
  );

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

  const bounds = pathBounds(path);

  // Elevation layout, folded into the path and lit-span line layers only when
  // cinematic altitude mode is on. Kept as an empty object otherwise so the
  // draped fallback and the 2D view are byte-for-byte their old selves —
  // line-elevation-reference defaults to "none", which is the flat behaviour.
  const lineElevation: Partial<LineLayerSpecification["layout"]> =
    cinematic && altitudeMode
      ? { "line-elevation-reference": "sea", "line-z-offset": LINE_Z_OFFSET }
      : {};
  // Whether the aircraft rides at altitude this frame. Also the marker layer's
  // identity: `symbol-elevation-reference` defaults to "ground" and does NOT
  // reliably re-lay-out when flipped to "sea" via setLayoutProperty on a live
  // symbol layer — the plane would keep sitting terrain-relative (terrain +
  // altitude) while the ribbon is sea-absolute (altitude), a constant gap the
  // height of the ground below. So the elevated marker is a *distinct* layer,
  // created fresh with the sea reference baked in rather than hot-patched.
  const markerElevated = cinematic && altitudeMode;
  // Same split the line uses, but for the symbol: reference is layout, offset is
  // paint. `symbol-elevation-reference: "sea"` puts the plane at true MSL, the
  // same datum line-z-offset uses, so plane and ribbon share one height.
  const markerElevationLayout: Partial<SymbolLayerSpecification["layout"]> =
    markerElevated ? { "symbol-elevation-reference": "sea" } : {};
  const markerElevationPaint: Partial<SymbolLayerSpecification["paint"]> =
    markerElevated ? { "symbol-z-offset": ["get", "alt"] } : {};

  /**
   * Scrubbing. Handled on the container rather than an overlay, so the
   * profile's own event markers keep receiving hover — an overlay wide enough
   * to click would have swallowed exactly the interaction ticket 07 built.
   */
  const scrubTo = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    seek(
      seekTarget({
        clientX,
        left: rect.left,
        width: rect.width,
        insetLeft: Y_AXIS_WIDTH,
        insetRight: CHART_MARGIN.right,
        start,
        end,
      }),
    );
  };

  const onScrubStart = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    scrubTo(event.clientX, element);
    // Drag continues on the window, so the pointer may leave the chart without
    // the scrub sticking mid-gesture.
    const onMove = (move: PointerEvent) => scrubTo(move.clientX, element);
    const onUp = () => {
      globalThis.removeEventListener("pointermove", onMove);
      globalThis.removeEventListener("pointerup", onUp);
      endDrag.current = null;
    };
    globalThis.addEventListener("pointermove", onMove);
    globalThis.addEventListener("pointerup", onUp);
    endDrag.current = onUp;
  };

  const onScrubKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // One arrow press is a percent of the flight, which is a useful step at
    // both forty minutes and five hours; a fixed number of seconds is not.
    const step = (end - start) / 100;
    if (event.key === "ArrowRight") seek(clock + step);
    else if (event.key === "ArrowLeft") seek(clock - step);
    else if (event.key === "Home") seek(start);
    else if (event.key === "End") seek(end);
    else return;
    event.preventDefault();
  };

  const onMapHover = (event: MapMouseEvent) => {
    const id = event.features?.[0]?.properties?.event_id as string | undefined;
    setActiveEvent(id ?? null);
  };

  return (
    <Card className="overflow-hidden py-0">
      <CardContent className="p-0">
        <div className="relative h-[380px] w-full">
          {loading ? (
            <Skeleton className="absolute inset-0" />
          ) : error ? (
            <p className="text-destructive p-4 text-sm">{error}</p>
          ) : bounds == null ? (
            // Degrade visibly, not silently: no path is a statement about
            // coverage, and a blank map would read as a rendering bug.
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-1 p-6 text-center text-sm">
              <span>No flown path for {props.icao24} in this interval.</span>
              <span className="text-xs">
                {/* The window the endpoint actually read, not the props — in
                    segment mode the props carry no interval at all, and
                    "null → null" under an empty map reads as the bug it isn't. */}
                {notice ??
                  (resolved
                    ? `${resolved.resolvedFrom} → ${resolved.resolvedTo}`
                    : null)}
              </span>
            </div>
          ) : (
            <Map
              ref={mapRef}
              mapboxAccessToken={token}
              initialViewState={{ bounds, fitBoundsOptions: { padding: 48 } }}
              mapStyle="mapbox://styles/mapbox/dark-v11"
              // Mapbox's own ceiling; the chase pose sits under it so the sky
              // stays in frame rather than the camera going fully horizontal.
              maxPitch={85}
              interactiveLayerIds={["trajectory-events"]}
              onLoad={(event: MapEvent) => {
                void addPlaneImage(event.target).then(setPlaneReady);
              }}
              onMouseMove={onMapHover}
              onMouseLeave={() => setActiveEvent(null)}
              style={{ width: "100%", height: "100%" }}
            >
              {/* Terrain source and sky, declared always but inert until the
                  chase-cam effect calls setTerrain and tilts the camera —
                  invisible at pitch 0 with no terrain, so they cost the 2D
                  view nothing. */}
              <Source
                id={TERRAIN_DEM_ID}
                type="raster-dem"
                url="mapbox://mapbox.mapbox-terrain-dem-v1"
                tileSize={512}
                maxzoom={14}
              />
              <Layer
                id="trajectory-sky"
                type="sky"
                paint={{
                  "sky-type": "atmosphere",
                  "sky-atmosphere-sun": [0, 0],
                  "sky-atmosphere-sun-intensity": 5,
                }}
              />
              {/* 3D buildings. Added in cinematic and left to the style's own
                  zoom rules — invisible over a rural training orbit, and the
                  dramatic foreground on a descent into a city. Costs nothing
                  until the camera is low enough to draw it. */}
              {cinematic ? (
                <Layer
                  id="trajectory-buildings"
                  type="fill-extrusion"
                  source="composite"
                  source-layer="building"
                  minzoom={14}
                  filter={["==", ["get", "extrude"], "true"]}
                  paint={{
                    "fill-extrusion-color": "#242a36",
                    "fill-extrusion-height": ["get", "height"],
                    "fill-extrusion-base": ["get", "min_height"],
                    "fill-extrusion-opacity": 0.85,
                  }}
                />
              ) : null}
              {/* The flown track. In altitude mode it rises to true baro_altitude
                  (line-z-offset over each vector, elevation-reference "sea"); in
                  the draped fallback and 2D it is the old flat line.

                  `lineMetrics` is required, not optional: line-z-offset varies
                  the height along the line through `line-progress`, and Mapbox
                  only computes line-progress when the source opts into line
                  metrics. Without it the ribbon collapses flat (and warns). */}
              <Source
                id="trajectory-path-src"
                type="geojson"
                data={pathGeojson}
                lineMetrics
              >
                <Layer
                  id="trajectory-path"
                  type="line"
                  layout={{
                    "line-cap": "round",
                    "line-join": "round",
                    ...lineElevation,
                  }}
                  paint={{
                    "line-color": PATH_COLOR,
                    "line-width": 2,
                    "line-opacity": 0.9,
                  }}
                />
              </Source>
              {/* The lit Event's covered arc, drawn over the base path but under
                  the dots: a coloured glow tracing the exact loops (or bank, or
                  climb leg) the marker summarises. Rides the elevated ribbon in
                  altitude mode via its own zSamples, so a lit orbit glows at
                  altitude rather than on the dirt beneath it. */}
              <Source
                id="trajectory-lit-spans-src"
                type="geojson"
                data={litSpansGeojson}
                lineMetrics
              >
                <Layer
                  id="trajectory-lit-spans"
                  type="line"
                  layout={{
                    "line-cap": "round",
                    "line-join": "round",
                    ...lineElevation,
                  }}
                  paint={{
                    "line-color": ["get", "color"],
                    "line-width": 5,
                    "line-opacity": 0.55,
                    "line-blur": 1,
                  }}
                />
              </Source>
              <Source
                id="trajectory-events-src"
                type="geojson"
                data={eventsGeojson}
              >
                <Layer
                  id="trajectory-events"
                  type="circle"
                  paint={{
                    "circle-color": ["get", "color"],
                    "circle-radius": [
                      "case",
                      ["==", ["get", "active"], 1],
                      9,
                      5,
                    ],
                    "circle-opacity": [
                      "case",
                      ["==", ["get", "faded"], 1],
                      0.3,
                      0.95,
                    ],
                    "circle-stroke-color": "#0b1220",
                    "circle-stroke-width": 1.5,
                  }}
                />
              </Source>
              {/* Declared after the events so the aircraft draws on top of a
                  marker it is currently passing through. */}
              <Source
                id="trajectory-marker-src"
                type="geojson"
                data={markerGeojson}
              >
                {/* Two layers rather than one with a switched layout: swapping
                    `text-field` for `icon-image` on a live layer leaves the
                    unset property behind, and mounting whichever one is
                    warranted keeps the removal to Mapbox. Bearing, in both
                    cases, comes from the drawn curve's tangent — never from the
                    State Vector's `heading`, which is ~8% null, and an aircraft
                    pointing north because a value was missing is a claim the
                    data does not support. */}
                {/* `key` (and a matching distinct id) flips with the elevation
                    state so React unmounts the old layer and mounts a new one —
                    the only way symbol-elevation-reference reliably takes, since
                    it is fixed at layer creation, not hot-swappable. */}
                {planeReady ? (
                  <Layer
                    key={markerElevated ? "marker-3d" : "marker-2d"}
                    id={
                      markerElevated
                        ? "trajectory-marker-3d"
                        : "trajectory-marker"
                    }
                    type="symbol"
                    // Safe because `planeReady` is the return of `hasImage`
                    // after registration, not an assumption that it worked.
                    layout={{
                      "icon-image": PLANE_IMAGE_ID,
                      "icon-rotate": ["get", "bearing"],
                      "icon-rotation-alignment": "map",
                      "icon-allow-overlap": true,
                      "icon-ignore-placement": true,
                      ...markerElevationLayout,
                    }}
                    paint={markerElevationPaint}
                  />
                ) : (
                  <Layer
                    key={markerElevated ? "glyph-3d" : "glyph-2d"}
                    id={
                      markerElevated
                        ? "trajectory-marker-glyph-3d"
                        : "trajectory-marker-glyph"
                    }
                    type="symbol"
                    // The fallback the icon path is measured against: glyphs
                    // come from the style's font stack, so a marker always
                    // renders even if the image never arrives.
                    layout={{
                      "text-field": "▲",
                      "text-rotate": ["get", "bearing"],
                      "text-rotation-alignment": "map",
                      "text-allow-overlap": true,
                      "text-ignore-placement": true,
                      "text-size": 16,
                      ...markerElevationLayout,
                    }}
                    paint={{
                      "text-color": "#ffffff",
                      "text-halo-color": "#0b1220",
                      "text-halo-width": 1.5,
                      ...markerElevationPaint,
                    }}
                  />
                )}
              </Source>
            </Map>
          )}
          {/* Cinematic letterbox + label. Bars grow from zero height and the
              label fades, both on the same easing as the camera, so the frame
              closing in and the camera tilting read as one gesture. Purely
              decorative and pointer-transparent — the map underneath keeps
              every interaction. */}
          {bounds != null ? (
            <>
              <div
                className="pointer-events-none absolute inset-x-0 top-0 bg-black/85 transition-all duration-[1600ms] ease-in-out"
                style={{ height: cinematic ? "8%" : "0%" }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/85 transition-all duration-[1600ms] ease-in-out"
                style={{ height: cinematic ? "8%" : "0%" }}
              />
              <div
                className="pointer-events-none absolute bottom-[9%] left-3 flex items-center gap-1.5 font-mono text-[10px] tracking-[0.18em] text-white/80 uppercase transition-opacity duration-700"
                style={{ opacity: cinematic ? 1 : 0 }}
              >
                <span className="inline-block size-1.5 animate-pulse rounded-full bg-red-500" />
                Chase cam
              </div>
              {/* Why a flat chase, said out loud: a coverage-gated track stays
                  draped, and without this note a viewer who just saw a flight
                  fly at altitude reads the flat one as broken (ADR-0008). */}
              {cinematic && !altitudeMode && path.length > 1 ? (
                <div className="pointer-events-none absolute bottom-[9%] right-3 font-mono text-[10px] tracking-[0.1em] text-white/55">
                  altitude coverage too sparse for 3D — showing ground track
                </div>
              ) : null}
            </>
          ) : null}
          {notice && bounds != null ? (
            <div className="bg-background/80 text-muted-foreground absolute top-2 left-2 max-w-[80%] rounded px-2 py-1 text-xs backdrop-blur">
              {notice}
            </div>
          ) : null}
          {/* Top-right: Mapbox owns both bottom corners (logo left,
              attribution right), and a status chip parked over the logo reads
              as a rendering fault. */}
          <div className="bg-background/80 text-muted-foreground absolute top-2 right-2 rounded px-2 py-1 text-xs backdrop-blur">
            {props.icao24} · {path.length.toLocaleString()} vectors ·{" "}
            {eventRows.length} events
            {props.title ? ` · ${props.title}` : ""}
          </div>
        </div>

        <div className="border-border/60 border-t p-3">
          {/* How the path begins and ends, in the endpoint's own words. Only
              two of the eight boundary causes are a real takeoff or landing —
              a path can start mid-flight, leave the coverage area, or still be
              in progress — so this sits above the replay as the caption for
              what is being shown, never abbreviated to "A → B" (ADR-0009). */}
          {resolved?.boundaryNote ? (
            <p className="text-muted-foreground mb-2 font-mono text-[11px] tracking-tight">
              {resolved.boundaryNote}
            </p>
          ) : null}

          {/* Transport. Rendered only when there is a path to replay — a play
              button over an empty interval promises motion that cannot happen. */}
          {!loading && path.length > 1 ? (
            <div className="mb-2 flex items-center gap-3">
              <button
                type="button"
                onClick={toggle}
                aria-label={playing ? "Pause replay" : "Play replay"}
                className="bg-secondary hover:bg-secondary/80 text-foreground flex size-7 items-center justify-center rounded-full transition-colors"
              >
                {playing ? (
                  <Pause className="size-3.5" />
                ) : (
                  <Play className="size-3.5 translate-x-px" />
                )}
              </button>

              <div className="flex items-center gap-1">
                {PLAYBACK_SPEEDS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setSpeed(option as PlaybackSpeed)}
                    aria-pressed={speed === option}
                    className={
                      speed === option
                        ? "bg-secondary text-foreground rounded px-1.5 py-0.5 font-mono text-[10px]"
                        : "text-muted-foreground hover:text-foreground rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors"
                    }
                  >
                    {option}×
                  </button>
                ))}
              </div>

              {/* The clock is the replay position, not the wall clock — it is
                  the one number that says which instant everything on screen
                  is describing. */}
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                {formatClock(clock)} UTC
              </span>

              {/* Chase cam. Terrain-relative, so it never claims an altitude
                  the aircraft did not report — the reason it is a chase and not
                  a cockpit POV. Pushed to the right, apart from the transport,
                  because it changes the whole view rather than the playhead. */}
              <button
                type="button"
                onClick={() => setCinematic((on) => !on)}
                aria-pressed={cinematic}
                className={
                  cinematic
                    ? "border-primary/50 text-foreground ml-auto flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors"
                    : "border-border text-muted-foreground hover:text-foreground ml-auto flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors"
                }
              >
                <Video className="size-3.5" />
                {cinematic ? "Exit cinematic" : "Cinematic"}
              </button>
            </div>
          ) : null}

          {loading ? (
            <Skeleton className="h-[160px] w-full" />
          ) : profile.length === 0 ? null : (
            <div
              className="relative cursor-pointer"
              role="slider"
              tabIndex={0}
              aria-label="Replay position"
              aria-valuemin={start}
              aria-valuemax={end}
              aria-valuenow={clock}
              aria-valuetext={`${formatClock(clock)} UTC`}
              onPointerDown={onScrubStart}
              onKeyDown={onScrubKey}
            >
              {chart}
              {/* The playback cursor. Positioned from the same geometry the
                  chart uses, so it cannot drift from the altitude beneath it. */}
              <div
                className="pointer-events-none absolute w-px bg-white/70"
                style={{
                  left: `calc(${Y_AXIS_WIDTH}px + ${progressFraction(clock, start, end)} * (100% - ${Y_AXIS_WIDTH + CHART_MARGIN.right}px))`,
                  top: CHART_MARGIN.top,
                  bottom: X_AXIS_HEIGHT,
                }}
              />
            </div>
          )}

          <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {eventsError ? (
              <span className="text-destructive">
                Events unavailable: {eventsError}
              </span>
            ) : eventRows.length === 0 ? (
              <span>No detected events on this path.</span>
            ) : (
              eventRows.map((event) => {
                // An Event is an interval and is matched by overlap, so its true
                // span can run past the drawn path on either side (see
                // queryFlightEvents). Said out loud, "13:47" on a path that
                // starts 13:48 reads as precision; left unsaid it reads as a bug.
                const beganBefore = path.length > 0 && event.started_at < start;
                const continuesPast = path.length > 0 && event.ended_at > end;
                const outsideNote = beganBefore
                  ? continuesPast
                    ? "extends beyond this window"
                    : "began before this window"
                  : continuesPast
                    ? "continues past this window"
                    : null;
                return (
                  <button
                    key={event.event_id}
                    type="button"
                    onMouseEnter={() => setActiveEvent(event.event_id)}
                    onMouseLeave={() => setActiveEvent(null)}
                    onFocus={() => setActiveEvent(event.event_id)}
                    onBlur={() => setActiveEvent(null)}
                    className={
                      event.event_id === activeEvent
                        ? "text-foreground flex items-center gap-1.5"
                        : "flex items-center gap-1.5"
                    }
                  >
                    <span
                      className="inline-block size-2 rounded-full"
                      style={{ backgroundColor: KIND_COLOR[event.kind] }}
                    />
                    {KIND_LABEL[event.kind]} {formatClock(event.started_at)} ·{" "}
                    {/* A magnitude is uninterpretable without its unit. */}
                    {event.magnitude.toFixed(1)} {KIND_UNIT[event.kind]}
                    {outsideNote ? (
                      <span className="text-muted-foreground/70 italic">
                        ↔ {outsideNote}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
