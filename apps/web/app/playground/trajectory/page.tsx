"use client";

import { Trajectory } from "@repo/ui/openui/components/trajectory";

/**
 * The `Trajectory` component with fixed props, so the static layer can be
 * looked at without going through the agent.
 *
 * Three cases, each chosen because it is one of the ticket's acceptance
 * criteria rather than a pleasant demo:
 *
 *   1. An orbiter from the demo Window with five detected orbits — the path
 *      visibly loops and every event is marked twice.
 *   2. The same aircraft with `highlight`, to check emphasis recedes the other
 *      kinds rather than hiding them.
 *   3. An address with no vectors in range, to check the component degrades
 *      visibly rather than rendering an empty map.
 */

const WINDOW = { from: "2026-07-20T13:00:00Z", to: "2026-07-20T18:00:00Z" };

/** N3775D: five orbits in the Window, and ~70% of its baro_altitude is null — the gap case and the loop case in one aircraft. */
const ORBITER = "a450d7";

/** Trajectory draws no children; the renderer only ever calls this for composed components like Stack. */
const NO_CHILDREN = () => null;

export default function TrajectoryConcept() {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-10">
      <header className="max-w-lg">
        <h1 className="text-2xl font-semibold tracking-tight">Trajectory</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          One aircraft&apos;s flown path with its detected events marked on both
          the map and the altitude profile. Hover a marker in either — or an
          entry in the legend — to light up its twin.
        </p>
        <p className="text-muted-foreground mt-2 text-sm">
          Press <span className="text-foreground font-medium">Cinematic</span> in
          the transport bar to tilt the camera behind the aircraft over 3D
          terrain and fly the orbit from a chase view — the 2D top-down replay is
          one press away and untouched. The chase is terrain-relative on purpose:
          the demo subject&apos;s altitude is ~70% null, and a chase camera never
          has to invent a height the aircraft did not report.
        </p>
      </header>

      <div className="mt-10 flex flex-col gap-12">
        <Case label="TEMP · SCARY81 (altitude mode)">
          <Trajectory
            props={{
              title: "SCARY81 altitude repro",
              icao24: "ae13f7",
              from: "2026-07-22T14:00:00Z",
              to: "2026-07-22T16:00:00Z",
            }}
            renderNode={NO_CHILDREN}
          />
        </Case>

        <Case label="Orbiter · all kinds">
          <Trajectory
            props={{
              title: "N3775D over the Window",
              icao24: ORBITER,
              ...WINDOW,
            }}
            renderNode={NO_CHILDREN}
          />
        </Case>

        <Case label="Orbiter · highlight=orbit">
          <Trajectory
            props={{
              title: "N3775D, orbits emphasised",
              icao24: ORBITER,
              ...WINDOW,
              highlight: "orbit",
            }}
            renderNode={NO_CHILDREN}
          />
        </Case>

        <Case label="No vectors in range">
          <Trajectory
            props={{
              title: "Nothing here",
              icao24: "000001",
              ...WINDOW,
            }}
            renderNode={NO_CHILDREN}
          />
        </Case>
      </div>
    </main>
  );
}

function Case({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-muted-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
        {label}
      </h2>
      {children}
    </section>
  );
}
