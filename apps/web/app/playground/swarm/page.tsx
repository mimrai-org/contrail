import { FlightSwarm } from "@repo/ui/openui/components/flight-swarm";

/**
 * Audition for the FlightSwarm Artifact: EUROCONTROL-style replay of real
 * days from ClickHouse. The controls this page once hosted (dates, region,
 * projection, day length) graduated into the component itself — the agent
 * supplies the opening state, the reader owns it from there. What renders
 * here is exactly what an agent emission renders in chat.
 */
export default function SwarmConcept() {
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
          2020 is the pandemic, no words needed. Change the days, region,
          projection and speed on the component itself.
        </p>
      </header>

      <div className="mt-8">
        <FlightSwarm
          props={{
            title: "The sky, one year apart",
            dates: ["2019-04-03", "2020-04-01"],
            bbox: [34, 62, -12, 32],
            durationSec: 45,
          }}
        />
      </div>
    </main>
  );
}
