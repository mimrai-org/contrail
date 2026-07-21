"use client";

import { useState } from "react";
import { FlightSwarm } from "@repo/ui/openui/components/flight-swarm";

/**
 * Audition for the FlightSwarm Artifact: EUROCONTROL-style replay of real
 * days from ClickHouse, before any agent wiring. Every control here maps to
 * a future component prop, so what survives the audition is the schema.
 */

const DAY_PAIRS = [
  {
    label: "Apr 2019 vs Apr 2020 · the collapse",
    dates: ["2019-04-03", "2020-04-01"],
  },
  {
    label: "Aug 2019 vs Aug 2020 · peak summer",
    dates: ["2019-08-30", "2020-08-28"],
  },
  {
    label: "Easter Sunday 2020 · quietest day, alone",
    dates: ["2020-04-12"],
  },
] as const;

const REGIONS = [
  { label: "Europe", bbox: [34, 62, -12, 32] as number[] },
  { label: "CONUS", bbox: [24, 50, -125, -66] as number[] },
  { label: "World", bbox: null },
] as const;

const DURATIONS = [30, 45, 90] as const;

export default function SwarmConcept() {
  const [pairIndex, setPairIndex] = useState(0);
  const [regionIndex, setRegionIndex] = useState(0);
  const [duration, setDuration] = useState<number>(45);
  const [globe, setGlobe] = useState(false);

  const pair = DAY_PAIRS[pairIndex] ?? DAY_PAIRS[0];
  const region = REGIONS[regionIndex] ?? REGIONS[0];

  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-10">
      <header className="max-w-xl">
        <h1 className="text-2xl font-semibold tracking-tight">Flight swarm</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Every flight of a real day as a moving dot, interpolated
          origin→destination from{" "}
          <code className="text-foreground font-mono text-xs">
            queryFlightSwarm()
          </code>{" "}
          over the day-ordered <span className="font-mono">flight_tracks</span>{" "}
          derived table. Two days share one clock — April 2019 next to April
          2020 is the pandemic, no words needed.
        </p>
      </header>

      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <ControlGroup label="Days">
          {DAY_PAIRS.map((option, i) => (
            <ToggleButton
              key={option.label}
              active={i === pairIndex}
              onClick={() => setPairIndex(i)}
            >
              {option.label}
            </ToggleButton>
          ))}
        </ControlGroup>
        <ControlGroup label="Region">
          {REGIONS.map((option, i) => (
            <ToggleButton
              key={option.label}
              active={i === regionIndex}
              onClick={() => setRegionIndex(i)}
            >
              {option.label}
            </ToggleButton>
          ))}
        </ControlGroup>
        <ControlGroup label="Day length">
          {DURATIONS.map((option) => (
            <ToggleButton
              key={option}
              active={option === duration}
              onClick={() => setDuration(option)}
            >
              {option}s
            </ToggleButton>
          ))}
        </ControlGroup>
        <ControlGroup label="Projection">
          <ToggleButton active={!globe} onClick={() => setGlobe(false)}>
            Flat
          </ToggleButton>
          <ToggleButton active={globe} onClick={() => setGlobe(true)}>
            Globe
          </ToggleButton>
        </ControlGroup>
      </div>

      <div className="mt-6">
        <FlightSwarm
          key={`${pair.dates.join(",")}|${region.label}|${globe ? "globe" : "flat"}`}
          props={{
            title: pair.label,
            dates: [...pair.dates],
            bbox: region.bbox,
            durationSec: duration,
            globe,
          }}
        />
      </div>
    </main>
  );
}

function ControlGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground font-mono text-[10px] tracking-widest uppercase">
        {label}
      </span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

function ToggleButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "bg-secondary text-foreground rounded-md px-2.5 py-1 text-xs font-medium"
          : "text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1 text-xs transition-colors"
      }
    >
      {children}
    </button>
  );
}
