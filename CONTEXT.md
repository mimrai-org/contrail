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

**Artifact**:
The typed visual answer the agent emits instead of text: a value discriminated by its type that the frontend knows how to render.
_Avoid_: component, widget, chart (generic)

**Routemap**:
Artifact of origin→destination arcs over a map; shows the route network.

**Arc**:
An aggregated route between two airports with its flight volume; the constituent of the Routemap.
_Avoid_: route (bare), line

**Livemap**:
Live radar Artifact: recent State Vectors as aircraft positioned and oriented by heading.

**Plane**:
The most recent State Vector of an aircraft as presented by the Livemap.
_Avoid_: airplane (in the contract), aircraft

**Tool**:
An agent capability that runs queries and produces an Artifact. The LLM picks the Tool, the Tool supplies the data, the renderer draws.
_Avoid_: function, command, action
