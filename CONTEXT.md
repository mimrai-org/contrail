# Contrail

Geospatial air-traffic chat agent: the user asks in natural language and the answer is an interactive visual, not a wall of text. The OpenSky API is a snapshot with no memory; Contrail is the queryable memory. Single context shared by the whole monorepo.

## Language

### Data

**Flight**:
A complete flight observed by the OpenSky network: aircraft, origin, destination, and takeoff/landing times. The unit of the deep historical record (2019-01 through 2021-06, worldwide — a window that brackets the COVID-19 collapse).
_Avoid_: trip, journey, historical flight

**State Vector**:
The position and kinematics of an aircraft at one instant: coordinates, altitude, velocity, heading. The unit of trajectories, replays and radar.
_Avoid_: ping, point, position

**Live Poll**:
The periodic capture of the current State Vectors over the Bounding Box via the OpenSky API.
_Avoid_: scraping, sync

**Bounding Box**:
The geographic region Contrail captures and remembers. Continental US (CONUS).
_Avoid_: region, area (when referring to the capture region)

**Ingestion**:
The continuous process that turns OpenSky's amnesiac API into queryable memory — the "time machine".

**Derived Table**:
A read-optimised table rebuilt from `flights` after each seed via staging + `EXCHANGE TABLES`, so no request-time query ever aggregates 66M rows: `route_stats`, `route_stats_monthly`, `flight_counts_daily`, `airline_stats_monthly`, `flight_tracks`. Distinct from the live materialized views, which update incrementally with Ingestion.
_Avoid_: cache, materialized view (for these)

**Airline**:
The three-letter ICAO callsign prefix (SWA, DAL, RYR…) of callsigns shaped like airline flight numbers — the one piece of operator identity the dataset carries, covering 73% of Flights. General aviation has no Airline.
_Avoid_: carrier, operator (as data terms)

### Events

**Event**:
A kinematic *fact* a detector found in an aircraft's State Vectors — an orbit, a sustained abnormal climb/descent, or a sharp turn — with the interval, location and magnitude it occurred at. It says the aircraft *did* something, measured against a stated threshold; it does not say the thing was unusual. The three kinds are `orbit`, `vertical_rate`, `sharp_turn`. An Event is an *interval*, so it can begin before or end after the window it is drawn in (`queryFlightEvents` matches on overlap, not containment).
_Avoid_: anomaly (an Event is not yet ranked), incident, alert

**Anomaly**:
An Event *ranked* against the aircraft observed alongside it in the same interval — its percentile and "×typical" among peers. Rarity is the added claim; it needs the peer population, so only `find-anomalies` / `queryAnomalyRanking` can make it, and never across kinds (an orbit and a sharp turn are not comparable). The Trajectory Component shows Events, never Anomalies.
_Avoid_: event (drop the comparative claim), outlier

**Representative point**:
The single lon/lat an Event is marked at. Kind-specific: an orbit's is the **centroid** — what it was circling, which sits in the empty middle of the ring, not on the path — while `vertical_rate` and `sharp_turn` use the manoeuvre's **start** vector, which lies on the drawn path. The centroid being off-path is correct, not drift; the drawn curve still passes through every observed vector.
_Avoid_: marker position, event location (when precision matters)

### Agent

See ADR-0006 for why the visual answer is a component call rather than a typed value.

**Component**:
One entry in the agent's visual vocabulary — a name, a Zod prop schema and a React implementation, declared together in `@repo/ui/src/openui/library.ts`. The library is closed: it is the complete set of things the agent can draw.
_Avoid_: widget, chart (generic), Artifact (the superseded model)

**OpenUI Lang**:
The line-oriented DSL the agent writes to compose Components (`root = Livemap("Traffic over Florida", [24, 31, -88, -80])`). It rides the ordinary assistant text stream inside a fenced block, not a tool call.
_Avoid_: spec, UI JSON

**Routemap**:
Component drawing origin→destination Arcs over a map; shows the historical route network. Its `month` prop snapshots a single month; `timeline` animates all 30 months with a slider — arcs at zero stay visible as ghosts.

**Arc**:
An aggregated route between two airports with its flight volume; the constituent of the Routemap.
_Avoid_: route (bare), line

**Livemap**:
Live radar Component: recent State Vectors as aircraft positioned and oriented by heading. Clicking one becomes a chat turn.

**Plane**:
The most recent State Vector of an aircraft as presented by the Livemap.
_Avoid_: airplane (in the contract), aircraft

**Trajectory**:
Component drawing one aircraft's flown path from its observed State Vectors, with the altitude profile and detected Events marked on both. The vertices are observed; the path between them is drawn.
_Avoid_: track, route, flight path

**TrendChart**:
Component drawing flight volume over time (day or month granularity) — the COVID collapse curve. Its markers pin well-known dated events; they pair with the curve, never assert causes.

**AirlineTrends**:
Component drawing monthly volume per Airline as one line each; `indexed` mode normalises every Airline to its own 2019 average (100 = pre-COVID level).

**FlightSwarm**:
Component replaying one or two real days as moving dots, each Flight interpolated origin→destination across its firstseen→lastseen window, on one shared clock. The days, times and counts are real; the in-between positions are interpolation, and the UI says so.
_Avoid_: simulation, particles, radar replay

**Tool**:
A server-side capability the model calls in order to *reason* — it returns small aggregates, never rows. Distinct from an OpenUI `toolProvider` fetcher, which is client-side and resolves a Component's parameters into rows. Always say which is meant.
_Avoid_: function, command, action

**Parameters, not datasets**:
The rule governing every Component prop. The agent emits the *parameters* of a query (bounding box, window, limit, source); the Component fetches its own rows from the web read API. Every prop value is a token the model types, so data never travels through the model.
