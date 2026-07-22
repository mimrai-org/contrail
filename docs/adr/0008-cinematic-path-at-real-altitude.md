# Cinematic Trajectory path at real altitude, coverage-gated

The cinematic (chase-cam) Trajectory replay originally **avoided** altitude on
purpose: the path was draped flat on the terrain and the camera was
terrain-relative, riding a fixed height above the ground behind the aircraft.
The stated reason (see the superseded comments in `chase-camera.ts` and
`trajectory.tsx`) was that `baro_altitude` is null on a large and
aircraft-dependent share of vectors — ~70% on the original demo subject — so
placing the path or the eye at an interpolated height would "show an altitude
the aircraft never reported."

We decided to reverse that. Draping a jet cruising at 3 km flat on the dirt is
not more honest than elevating it — it is a *different* falsehood, and it hides
the single most interesting thing the altitude profile shows. So in cinematic
mode the path now rises to true `baro_altitude` (`line-z-offset`,
`line-elevation-reference: "sea"`, real metres), the aircraft rides that
altitude (`symbol-z-offset`), and the chase camera flies a true 3D eye position
behind and above it via the free-camera API. Vertical scale is true-to-life:
terrain exaggeration drops from 1.4× to 1.0× in this mode so ground and air
share one honest ruler. 3D buildings (`fill-extrusion`) are added and left to
the style's own zoom rules — invisible over a rural orbit, dramatic on a city
approach.

The null problem the old design fled is solved by **gating, not draping**:
altitude mode engages only when a track's non-null `baro_altitude` fraction
clears **60%**, and within a qualifying track the residual gaps are
spline-interpolated exactly as lon/lat already are (a segment between two
vectors is drawn, not observed, in every dimension). A track below the gate
falls back to the original draped cinematic — byte-for-byte the old behaviour —
with a muted note ("altitude coverage too sparse for 3D — showing ground
track") so a flat chase reads as a stated limit, not a bug.

## Consequences

- The altitude **profile chart keeps `connectNulls={false}`** and shows gaps.
  This is a deliberate divergence from the 3D path, which interpolates z: a
  chart can render a gap that reads correctly as "no data"; a 3D ribbon cannot
  gap without looking broken. Two views, two honest choices.
- `chase-camera.ts` is no longer pure lon/lat geometry in altitude mode — it
  carries an altitude term and drives the free camera, not `jumpTo`.
- The 2D top-down view is unchanged; altitude is invisible there.
- The chase distances set here (1800 m behind, 700 m above) were tuned for a
  screen-constant sprite. ADR-0010 replaces that sprite with a true-dimension
  3D mesh in altitude mode and brings the eye in accordingly; the honest-ruler
  commitment above is the reason the camera moves rather than the aircraft
  growing.
