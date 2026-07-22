# A Flight Segment is resolved server-side, and both its ends carry a cause

Status: accepted

Clicking an aircraft on the Livemap emitted `Tell me about flight ${callsign}` and nothing else. The `Trajectory` component is addressed by `icao24`, `getFlightTimeline` refuses a callsign, and `findAnomalies` was the only tool whose result carried both — so the agent learned to call an _events_ tool in order to look up an _address_, and the path only reached the screen as a side effect of ranking rarity nobody had asked about. It failed for aircraft with no detected events, and for intervals outside the retained event range.

Nothing in the prompt said to do that. The coupling was structural, so it is fixed structurally: the click now carries the `icao24` the map already holds, and Trajectory gained a `segment: "current-flight"` mode. A click is a zero-tool turn.

That mode needs a departure and an arrival, and the live layer has neither. `flights` is the frozen Zenodo flightlist (ADR-0004) — an aircraft aloft now has no row in it. The segment is therefore _reconstructed_ from `states`: the latest contiguous airborne run, split at `on_ground` transitions and at gaps over `MAX_SAMPLE_GAP_SECONDS` (the same 120 s the detectors use, so a Trajectory and its Events never disagree about where a flight begins).

**Resolution happens in `queryFlightSegment`, not in the component or the agent.** Two callers resolving it independently could differ by one poll, which would put event markers off the drawn path — the exact failure `queryTrajectory` already refuses to smooth its way into. `/api/trajectory` echoes `resolvedFrom`/`resolvedTo`, and the Events read keys off those rather than resolving again.

**Both ends carry a cause rather than being narrated as a departure and an arrival.** A derived segment begins for four reasons and ends for four, and only `takeoff`/`landing` are real transitions. The others are `entered-coverage`/`left-coverage` (the Bounding Box edge), `coverage-gap` (ADR-0006 records that Ingestion has genuine holes), `retention-start`, and `airborne`. Calling all of them "departure to destination" would assert what was never observed — the one thing `CONTEXT.md` forbids throughout.

Edge and gap are not directly distinguishable: we only ever observe absence. They are separated by a heuristic — last vector within 0.5° of the box with a heading within 80° of the outward normal — and both phrasings avoid claiming an arrival, so a misclassification is cosmetic rather than a false claim. The 80° band is not decoration: a bare sign test makes `cos(90°)` a positive 6.1e-17 and reports every border-hugging transcontinental cruise as having left the country.

## Consequences

- Takeoff and landing points are given as **times only**. Naming them would need an airports table, and none exists — airport identity lives only as `origin`/`destination` strings inside the historical `flights`. A derived ICAO→centroid table from those 66M rows is the obvious follow-up, and is deliberately not in this change.
- The Events read is now serialised behind the trajectory read instead of parallel with it. Events were already decorative and non-fatal, so the extra round-trip costs nothing visible; `useQuery` gained a `null`-params idle state to express the dependency without inventing placeholder parameters.
- `COVERAGE_BBOX` duplicates `CONUS_BBOX` from the ingestion package, because `@repo/db` is the read layer and must not depend on `@repo/jobs`. A contract test asserts the two still agree.
- The same rule now governs `anomaly-cards.tsx`: its replay action carries the address and the Event's own interval (padded five minutes either side) instead of a bare callsign. It asks for an interval rather than a segment, because an Event is a past moment and not necessarily the aircraft's most recent flight.
- `resolveAircraft` closes the last path: a callsign typed in chat now has a lookup of its own, reading `states` and returning no ranking whatsoever. A callsign is not a key — it is reused across days and occasionally flown by two aircraft at once — so it returns *candidates* and the agent must say which it picked. With clicks carrying their own address and this covering the typed case, no route from a name to a drawn path passes through the events subsystem any more, and a test in `packages/agent` pins that structurally rather than by comment.
