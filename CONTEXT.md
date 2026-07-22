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

**Flight Segment**:
One continuous airborne run of a _live_ aircraft, derived from its State Vectors — the closest thing the live layer has to a Flight, and explicitly not one. A Flight comes from the frozen `flights` archive with named airports; a Flight Segment is reconstructed at read time by splitting `states` at `on_ground` transitions and at gaps over 120 s, and it is the answer to "show me this flight" for anything aloft now. Each end carries its own _cause_ (`takeoff`/`landing` when a transition was observed, otherwise `entered-coverage`/`left-coverage`, `coverage-gap`, `retention-start` or `airborne`), because only two of those are a real departure or arrival and the rest must not be narrated as one (ADR-0009).
_Avoid_: flight (bare), leg, trip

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
A kinematic _fact_ a detector found in an aircraft's State Vectors — an orbit, a sustained abnormal climb/descent, or a sharp turn — with the interval, location and magnitude it occurred at. It says the aircraft _did_ something, measured against a stated threshold; it does not say the thing was unusual. The three kinds are `orbit`, `vertical_rate`, `sharp_turn`. An Event is an _interval_, so it can begin before or end after the window it is drawn in (`queryFlightEvents` matches on overlap, not containment).
_Avoid_: anomaly (an Event is not yet ranked), incident, alert

**Anomaly**:
An Event _ranked_ against the aircraft observed alongside it in the same interval — its percentile and "×typical" among peers. Rarity is the added claim; it needs the peer population, so only `find-anomalies` / `queryAnomalyRanking` can make it, and never across kinds (an orbit and a sharp turn are not comparable). The Trajectory Component shows Events, never Anomalies.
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
Component drawing one aircraft's flown path from its observed State Vectors, with the altitude profile and detected Events marked on both. The vertices are observed; the path between them is drawn. It needs only an aircraft address and a window — never Events, which it fetches separately and non-fatally. The window is either an explicit interval or `segment: "current-flight"`, which resolves the aircraft's Flight Segment server-side and reports the two boundary causes with it (ADR-0009). In cinematic mode that drawn path also carries a _drawn altitude_ — the path rises to true `baro_altitude` when coverage clears the gate, and falls back to a flat ground-draped track when it does not (ADR-0008).
_Avoid_: track, route, flight path

**Aircraft Marker**:
The aircraft the Trajectory draws at playback time _t_: an interpolated position on the drawn curve, its tangent bearing, and — when altitude mode is engaged — its drawn altitude. Explicitly _not_ a State Vector and therefore not a Plane: a Plane is an observed datum, an Aircraft Marker is a point on a curve that is only observed where it happens to land on a vertex. The distinction is the same observed/drawn line the Trajectory keeps everywhere else.
_Avoid_: marker (bare — the map also carries Event markers and the profile chart its own), plane, symbol

**Kinematic Class**:
How an aircraft _flies_, as read off its own State Vectors — `jetlike`, `midrange` or `lightlike` — and the only basis on which the Aircraft Marker varies its shape. Classified once per track from the p90 of `velocity` (with `baro_altitude` where populated), never per frame, so the class describes the aircraft rather than the moment. It is emphatically **not** an aircraft type, category or wake class: `states` carries no `typecode`, so a shape that claimed one would be inventing it. The `-like` suffix is load-bearing — it carries the hedge into every place the value is named.
_Avoid_: aircraft type, typecode, wake category, size class, heavy/medium/light

**TrendChart**:
Component drawing flight volume over time (day or month granularity) — the COVID collapse curve. Its markers pin well-known dated events; they pair with the curve, never assert causes.

**AirlineTrends**:
Component drawing monthly volume per Airline as one line each; `indexed` mode normalises every Airline to its own 2019 average (100 = pre-COVID level).

**FlightSwarm**:
Component replaying one or two real days as moving dots, each Flight interpolated origin→destination across its firstseen→lastseen window, on one shared clock. The days, times and counts are real; the in-between positions are interpolation, and the UI says so.
_Avoid_: simulation, particles, radar replay

**Tool**:
A server-side capability the model calls in order to _reason_ — it returns small aggregates, never rows. Distinct from an OpenUI `toolProvider` fetcher, which is client-side and resolves a Component's parameters into rows. Always say which is meant.
_Avoid_: function, command, action

**Parameters, not datasets**:
The rule governing every Component prop. The agent emits the _parameters_ of a query (bounding box, window, limit, source); the Component fetches its own rows from the web read API. Every prop value is a token the model types, so data never travels through the model.

### Conversations

**Conversation**:
A chat thread as the user sees and manages it: the full message transcript, its title, its owning Visitor, its timestamps. The unit the sidebar lists, continues and deletes. Contrail owns it — Trigger.dev never exposes the transcript.
_Avoid_: session storage, chat history (as an entity), thread

**Session**:
The Trigger.dev durable primitive backing a Conversation: the paired `.in`/`.out` streams plus the runs that serve them, keyed by the Conversation's id. It survives refreshes, crashes and idle gaps and rebuilds the model's context on its own; it does not hold the user-visible transcript. Pure transport — never shown to the user.
_Avoid_: conversation (for the primitive), session storage (for the transcript)

**Visitor**:
An anonymous browser identity minted by the server into a long-lived cookie. Owns Conversations; Contrail has no accounts.
_Avoid_: user, account
