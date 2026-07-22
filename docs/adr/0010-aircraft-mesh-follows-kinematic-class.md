# The cinematic aircraft mesh follows Kinematic Class, not aircraft type

Status: proposed

The cinematic Trajectory replay draws its aircraft as a rasterised silhouette
(`plane-icon.ts`) on a `symbol` layer. Under the true-3D chase ADR-0008
introduced — real altitude, 1.0× terrain, true-height buildings, a 72° pitch —
a flat billboard reads as a sticker. We want a 3D mesh, in three variants.

Three variants of an aircraft shape is a **claim about the aircraft**, and the
obvious reading of it is aircraft type. `states` cannot support that reading:
it carries `icao24, callsign, lon, lat, baro_altitude, velocity, heading,
vertical_rate, on_ground` and no type of any kind. `typecode` exists only in
the frozen Zenodo `flights` archive (2019-01 through 2021-06), which by
definition has no row for an aircraft aloft now — the same asymmetry ADR-0009
had to work around for Flight Segments.

So the mesh varies by **Kinematic Class** — `jetlike` / `midrange` /
`lightlike` — a statement about how the aircraft *flew*, which is exactly what
`states` records. This is the same move ADR-0008 made when it replaced "avoid
altitude because it is often null" with "state precisely what is drawn and gate
it": the answer to a claim you cannot support is a smaller claim you can, not
silence and not decoration.

The class is computed **once per track**, from the p90 of `velocity` (with
`baro_altitude` where populated), never per frame. Per-frame classification
would make the same airliner `lightlike` on final and `jetlike` at cruise —
the class would describe the moment, not the aircraft, and the mesh would
visibly pop between geometries mid-replay. Where `baro_altitude` is null the
class falls back to velocity alone rather than to the smallest shape; letting a
null altitude force `lightlike` would be the draping mistake ADR-0008 named.
Cut points start at 150 m/s and 80 m/s, and live in a pure module with tests
beside `spline.ts` and `chase-camera.ts`.

## Considered options

- **Join `typecode` from `flights` by `icao24`.** True where it hits, and the
  obvious future enrichment — but a 2019–21 archive answering for live traffic
  needs its own coverage gate, and until it has one the mesh would be right for
  a shrinking subset and silently wrong everywhere else. Layer it *on top of*
  Kinematic Class later; do not ship it as the basis.
- **Callsign heuristic** (airline prefix → airliner). CONTEXT.md already
  records that Airline covers 73% of flights and that general aviation has no
  Airline at all, so absence of a prefix is weak evidence for anything.
- **Purely decorative** — three shapes cycled or random. Cheapest, and the one
  option a viewer cannot tell apart from a lie.
- **Wake-turbulence vocabulary** (`heavy`/`medium`/`light`) for the class
  values. Familiar, but it is a real regulatory classification keyed on MTOW,
  which we also do not have. The `-like` suffix was chosen instead precisely
  because it carries the hedge into every place the value is named.

## Consequences

- **The chase camera is retuned, and this edits ADR-0008's constants.**
  `CHASE_BEHIND_METERS`/`CHASE_HEIGHT_METERS` were 1800/700 — tuned for a
  sprite, whose size is screen-constant and so never had to frame a real
  object. A true-dimension aircraft (~38 m) at 1.9 km slant range is a speck.
  The eye comes in to roughly 220 m behind and 75 m above. The alternative —
  scaling the mesh up — would put a 300-metre aircraft over 1:1 terrain and
  true-height buildings, which is the exact falsehood ADR-0008 dropped
  exaggeration to 1.4× → 1.0× to avoid. The mesh is true-scale; the camera
  moves. Near-plane clipping at that range needs verifying against a real
  track.
- **The mesh is altitude-mode only.** Below ADR-0008's 60% coverage gate the
  draped fallback keeps the sprite, byte-for-byte as promised — its ground is
  1.4×-exaggerated, so a true-metre mesh there would not share one ruler with
  anything. The mesh therefore appears only when the data was good enough to
  earn it.
- **The Livemap and FlightSwarm are excluded structurally, not for cost.** A
  Kinematic Class needs a track; the Livemap holds one State Vector per
  aircraft and could only classify instantaneously — the per-frame
  classification rejected above. FlightSwarm has no velocity samples at all,
  only a straight-line origin→destination interpolation. At `pitch: 0` a mesh
  and a silhouette are also visually identical, so there is nothing to buy.
- **Bank is a modelled quantity.** `states` has no roll, but `orbit` is a
  first-class Event kind, and a detected orbit drawn wings-level would be the
  one manoeuvre the detectors hunt for and the renderer refuses to show. Bank
  is inferred from the drawn curve's turn rate under the coordinated-turn
  relation (`tan φ = ω·v / g`), clamped to ±35°. This sits inside ADR-0008's
  own principle that a segment between two vectors is drawn, not observed, *in
  every dimension* — bank is that principle applied to attitude. It is derived
  from the drawn curve, never from differencing raw `heading`, which is
  null-prone and wraps at 0/360.
- Pitch is **flight-path alignment** taken from the altitude ribbon's own
  slope, not an attitude. Real pitch differs from flight-path angle by angle of
  attack, which is unknowable here, so the code does not call it pitch.
- **`plane-icon.ts` stays, as the live fallback.** The sprite layer hides only
  once the mesh has provably completed a frame — not when the dynamic import
  resolves, since a lost GL context or a shader failure resolves the import
  fine and still draws nothing. This is `addPlaneImage`'s existing contract
  ("on fact rather than on hope") applied one layer up; `webglcontextlost`
  restores the sprite. Both nose north at 0°, asserted in tests, so the swap
  cannot spin the aircraft.
- Three.js is confined to one adapter file behind a dynamic `import()` taken on
  cinematic entry, inside the existing 1600 ms transition window. Geometry is
  authored as plain vertex arrays so it can be asserted in `bun test` with no
  GL context, keeping the discipline `spline.ts` and `chase-camera.ts` state
  outright.
- The custom layer is **depth-tested**, so an aircraft passing behind a ridge
  or a tower is occluded. Without it the true-scale terrain and true-height
  buildings buy nothing. The aircraft can therefore briefly disappear behind
  terrain — correct, and not to be mistaken for a broken marker.
