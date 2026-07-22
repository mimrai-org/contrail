import { chat } from "@trigger.dev/sdk/ai";
import type { ToolExecutionOptions, ToolSet } from "ai";

/**
 * Progress lines: what the agent is doing, while it does it (spec §7).
 *
 * The ticket proposed run metadata. This uses `chat.stream.append` with
 * `data-step` parts instead, for three reasons that all follow from the chat
 * already being a `chat.agent` consumed by `useChat`:
 *
 * 1. Data parts ride the same UIMessage stream as the assistant's text, so a
 *    line cannot arrive out of order relative to the answer it precedes. Run
 *    metadata is a second channel with its own timing, and reconciling the two
 *    is work with no payoff here.
 * 2. Chunks written through `chat.stream` are never accumulated into the
 *    response message, so the lines vanish when the turn is done rather than
 *    being persisted into history and replayed on every later turn.
 * 3. The frontend already subscribes; no second `useRealtimeRun`, no second
 *    token to mint.
 *
 * Writing the same `type` + `id` again updates the existing part rather than
 * appending a new one, so each step is one line that changes state in place.
 */

/** What a step looks like on the wire. `id` is the tool call id. `tool` is
 *  the tool's name, so the frontend can pick a visual per kind of action. */
export interface StepData {
  label: string;
  status: "running" | "done" | "failed";
  tool: string;
}

/**
 * How each tool announces itself.
 *
 * `start` is written before the query runs, so it can only describe intent.
 * `finish` runs against the real result and is where the honesty rule bites:
 * every number in a finish line is read out of the result, never from the
 * dataset's headline size. "Ranking 1,284 events" is a fact; "Analysing…" is
 * filler and is not used.
 */
interface Step {
  start: (args: Record<string, unknown>) => string;
  finish?: (result: unknown) => string | undefined;
}

const n = (value: number) => value.toLocaleString("en-US");

/** Reads a field off a tool result without trusting its shape. */
function field<T>(result: unknown, key: string): T | undefined {
  if (typeof result !== "object" || result === null) return undefined;
  return (result as Record<string, T>)[key];
}

/**
 * The scan badge already reads "3.1M positions scanned · 184 ms · ClickHouse".
 * Only its scanned clause belongs in a progress line — the rest is the badge's
 * job, and restating it here would be the same claim twice in two voices.
 */
function scanned(result: unknown): string | undefined {
  const badge = field<string>(result, "scanBadge");
  return badge?.split(" · ").find((part) => part.includes("scanned"));
}

/** Appends the scan clause to a line when the tool reported one. */
function withScan(line: string, result: unknown): string {
  const scan = scanned(result);
  return scan ? `${line} · ${scan}` : line;
}

const STEPS: Record<string, Step> = {
  findAnomalies: {
    start: (args) => (args.kind ? `Ranking ${String(args.kind)} events` : "Ranking events"),
    finish: (result) => {
      if (field<boolean>(result, "outOfWindow")) return "Interval lies outside the Window";
      const events = field<unknown[]>(result, "events") ?? [];
      if (events.length === 0) return "Searched the interval — no events crossed the thresholds";
      const peers = field<number>(result, "peerAircraft");
      const line = peers
        ? `Ranked ${n(events.length)} events among ${n(peers)} aircraft`
        : `Ranked ${n(events.length)} events`;
      return withScan(line, result);
    },
  },

  explainAnomaly: {
    start: () => "Building the explanation",
    finish: (result) => {
      const kind = field<string>(result, "kind");
      if (!kind) return "Event not found in this interval";
      const callsign = field<string>(result, "callsign");
      return withScan(`Explained the ${kind}${callsign ? ` by ${callsign}` : ""}`, result);
    },
  },

  getFlightTimeline: {
    start: (args) => `Reading the timeline for ${String(args.icao24 ?? "the aircraft")}`,
    finish: (result) => {
      if (field<boolean>(result, "outOfWindow")) return "Interval lies outside the Window";
      const count = field<number>(result, "eventCount") ?? 0;
      if (count === 0) return "No events for this aircraft in the interval";
      const callsigns = field<string[]>(result, "callsigns") ?? [];
      const who = callsigns[0] ? ` for ${callsigns[0]}` : "";
      return `Read ${n(count)} events${who}`;
    },
  },

  summarizeCovidImpact: {
    start: () => "Reading the pandemic era",
    finish: (result) => {
      const monthly = field<unknown[]>(result, "monthly") ?? [];
      return withScan(`Read ${n(monthly.length)} months`, result);
    },
  },

  summarizeAirspace: {
    start: () => "Reading the airspace",
    finish: (result) => {
      const aircraft = field<number>(result, "aircraft") ?? 0;
      if (aircraft === 0) return "No aircraft in this region and window";
      return withScan(`Read ${n(aircraft)} aircraft aloft`, result);
    },
  },

  summarizeRoutes: {
    start: () => "Reading the route network",
    finish: (result) => {
      // `routes` is the distinct-route COUNT (route_stats aggregate), not a
      // list — reading .length here is what silently failed every routes turn.
      const routes = field<number>(result, "routes");
      return withScan(routes ? `Read ${n(routes)} routes` : "Read the route network", result);
    },
  },

  summarizeAirlines: {
    start: () => "Reading the airlines",
    finish: (result) => {
      const airlines = field<unknown[]>(result, "airlines");
      return withScan(
        airlines ? `Read ${n(airlines.length)} airlines` : "Read the airlines",
        result,
      );
    },
  },
};

/**
 * Writes one step part. Total by construction.
 *
 * A progress line is decoration on top of an answer, so it must never be the
 * thing that fails a turn: outside a chat run — `bun test`, a scratch script —
 * there is no session to append to, and that has to be silence rather than a
 * throw. This is what satisfies "chat still works with streaming unavailable".
 */
async function write(id: string, data: StepData): Promise<void> {
  try {
    // Awaited, not fire-and-forget. `append` is async, and a step's two writes
    // share an id so the second overwrites the first — letting them race risks
    // "running" landing last and stranding the line, which is exactly the
    // orphan the criteria forbid. The cost is a stream write against a tool
    // call measured in hundreds of milliseconds.
    await chat.stream.append({ type: "data-step", id, data });
  } catch {
    // No session in scope — outside a chat run, or realtime unavailable. The
    // tool's own work is unaffected, which is the point: progress lines must
    // never be what fails a turn.
  }
}

/**
 * Wraps every tool so its call brackets itself with a progress line.
 *
 * Done here rather than inside each tool because the tools are the model's
 * interface to the data and should stay readable as that; the announcing is a
 * presentation concern layered over the whole set.
 */
export function withProgress<T extends ToolSet>(tools: T): T {
  const wrapped = Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const step = STEPS[name];
      if (!step || typeof tool.execute !== "function") return [name, tool];
      // Each tool's execute is typed to its own input schema, so across the set
      // the union narrows the parameter to `never`. The wrapper is generic over
      // the whole set and only forwards, so it widens once here; `withProgress`
      // returns T, which is where per-tool typing is restored.
      const execute = tool.execute.bind(tool) as (
        args: unknown,
        options: ToolExecutionOptions,
      ) => Promise<unknown>;

      return [
        name,
        {
          ...tool,
          execute: async (args: Record<string, unknown>, options: ToolExecutionOptions) => {
            const id = options.toolCallId;
            await write(id, { label: step.start(args), status: "running", tool: name });

            try {
              const result = await execute(args, options);
              // Falls back to the start label so a step always resolves; an
              // orphaned "running" line is the one outcome the criteria forbid.
              let label: string;
              try {
                label = step.finish?.(result) ?? step.start(args);
              } catch {
                // A finish formatter reading a stale result shape must degrade
                // to the start label, not convert a successful tool call into
                // a failed turn — the same invariant write() holds for itself.
                label = step.start(args);
              }
              await write(id, { label, status: "done", tool: name });
              return result;
            } catch (error) {
              // The worker log gets the real error; without this line a red
              // step in the UI is undiagnosable, because the AI SDK sanitises
              // tool errors to "An error occurred." before they persist.
              console.error(`[tools] ${name} failed`, error);
              // A failure has to be visible as a failure, not a line that
              // spins forever. The message is deliberately not included — it
              // can carry query text and connection details.
              await write(id, {
                label: `${step.start(args)} — failed`,
                status: "failed",
                tool: name,
              });
              throw error;
            }
          },
        },
      ];
    }),
  );

  return wrapped as T;
}
