# Contrail

Geospatial air-traffic chat agent: the user asks in natural language and the answer is an interactive visual, not a wall of text. The OpenSky API is a snapshot with no memory; Contrail is the queryable memory. Single context shared by the whole monorepo.

## Language

### Data

**Flight**:
A complete flight observed by the OpenSky network: aircraft, origin, destination, and takeoff/landing times. The unit of the deep historical record (2019-01 through 2021-06).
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

### Agent

See ADR-0006 for why the visual answer is a component call rather than a typed value.

**Component**:
One entry in the agent's visual vocabulary — a name, a Zod prop schema and a React implementation, declared together in `@repo/ui/src/openui/library.ts`. The library is closed: it is the complete set of things the agent can draw.
_Avoid_: widget, chart (generic), Artifact (the superseded model)

**OpenUI Lang**:
The line-oriented DSL the agent writes to compose Components (`root = Livemap("Traffic over Florida", [24, 31, -88, -80])`). It rides the ordinary assistant text stream inside a fenced block, not a tool call.
_Avoid_: spec, UI JSON

**Routemap**:
Component drawing origin→destination Arcs over a map; shows the historical route network.

**Arc**:
An aggregated route between two airports with its flight volume; the constituent of the Routemap.
_Avoid_: route (bare), line

**Livemap**:
Live radar Component: recent State Vectors as aircraft positioned and oriented by heading. Clicking one becomes a chat turn.

**Plane**:
The most recent State Vector of an aircraft as presented by the Livemap.
_Avoid_: airplane (in the contract), aircraft

**Tool**:
A server-side capability the model calls in order to *reason* — it returns small aggregates, never rows. Distinct from an OpenUI `toolProvider` fetcher, which is client-side and resolves a Component's parameters into rows. Always say which is meant.
_Avoid_: function, command, action

**Parameters, not datasets**:
The rule governing every Component prop. The agent emits the *parameters* of a query (bounding box, window, limit, source); the Component fetches its own rows from the web read API. Every prop value is a token the model types, so data never travels through the model.
