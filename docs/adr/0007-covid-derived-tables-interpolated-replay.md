# Temporal dimension via derived tables and interpolated replay (FlightSwarm)

The COVID era is the historical dataset's narrative asset (2019-01→2021-06:
intact network, March 2020 collapse, partial recovery), but `flights` (66M
rows, static after the seed) has it flattened, and scanning it at request time
costs ~7 s. We decided: materialise the temporal dimension into four derived
tables rebuilt after each seed with the same staging + `EXCHANGE TABLES`
pattern `route_stats` already used (STD-04) — `route_stats_monthly`
(route × month), `flight_counts_daily` (day), `airline_stats_monthly` (callsign
prefix × month) and `flight_tracks` (slim day-ordered copy: t0/t1 offsets +
Float32 coordinates). With `flight_tracks`, reading a full day goes from ~7 s
to ~0.1–1.2 s.

For the visual replay (FlightSwarm, EUROCONTROL style): the dataset has no
en-route positions, so each flight is **interpolated origin→destination**
between firstseen and lastseen. Honesty comes in three layers: the caption
declares it, the prompt forbids presenting it as radar tracks, and what is real
(which flights, when, between which airports, how many airborne) comes straight
out of ClickHouse. The render is a hand-rolled 2D canvas over react-map-gl:
typed arrays, a single requestAnimationFrame for both panels, a fast path
(static mercator: endpoints projected once, lerp in pixels) and a direct path
(globe or gesture: only the active flights, ~10% of the day, are projected per
frame, with hidden-hemisphere culling).

## Considered Options

- **Incremental materialized views**: no value here — `flights` is static
  after the seed; an MV only pays off with continuous inserts (the MVs live on
  the live side: `states_latest`, `traffic_density`). Rejected.
- **Direct `flights` scan + HTTP cache**: the first hit still costs ~7 s,
  unacceptable in a live demo; the cache doesn't fix the cold case. Rejected.
- **deck.gl (ScatterplotLayer/TripsLayer)**: solves the swarm render, but adds
  a second render system on top of react-map-gl and a heavy dependency in the
  middle of the window; the hand-rolled canvas is ~200 lines with full control
  of the look (additive blending, trails). Rejected.
- **GeoJSON `setData` per frame**: re-tiling and GC of tens of thousands of
  features at 60 fps doesn't keep up. Rejected.
- **Using real trajectories**: `states` only exists since the live Ingestion
  runs (ADR-0004); the historical record carries no en-route positions.
  Impossible, hence the labelled interpolation.
- **CustomLayerInterface WebGL inside the map**: future candidate if the
  direct path (globe: ~9K projections/frame/panel at peak hours) falls short
  on modest hardware. On the radar, not on the critical path.
