import { runs, tasks } from "@trigger.dev/sdk";
import { currentWindow } from "@repo/db";
import type { detectFlightEvents } from "../src/trigger/detect-flight-events";
import { DETECT_TASK_ID } from "../src/trigger/detect-flight-events";

/**
 * Rebuilds `flight_events` by hand — the day-2 threshold-tuning loop.
 *
 * Triggers by task id with a type-only import, matching chain-control.ts, so
 * task code never leaks into this script's bundle. Requires TRIGGER_SECRET_KEY
 * in the environment (bun loads .env from this directory automatically).
 *
 *   bun run scripts/detect-events.ts                     # rolling lookback, appended to history
 *   bun run scripts/detect-events.ts <from> <to>         # any ISO 8601 interval
 *   bun run scripts/detect-events.ts --replace           # wipe history, rebuild fresh
 *
 * Default mode APPENDS into the retained history and dedups, so re-running is
 * safe — an Event already on record is collapsed, never doubled. Pass --replace
 * to EXCHANGE a fresh table into place instead (discards all prior events),
 * which is what you want when tuning detector thresholds.
 */

const rollingWindow = currentWindow(Date.now());
const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith("--")));
const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [from = rollingWindow.from, to = rollingWindow.to] = positional;
const mode = flags.has("--replace") ? "replace" : "append";
const watch = !flags.has("--no-wait");

const handle = await tasks.trigger<typeof detectFlightEvents>(DETECT_TASK_ID, {
  from,
  to,
  mode,
});
console.log(`Detection enqueued: ${handle.id}  (${from} .. ${to}, ${mode})`);

if (!watch) process.exit(0);

// Follow to completion rather than fire-and-forget: when you are tuning a
// threshold, the counts ARE the answer, and making you go and find them in the
// dashboard is what turns a tight loop into a slow one.
for await (const run of runs.subscribeToRun<typeof detectFlightEvents>(handle.id)) {
  if (!run.isCompleted) continue;
  if (run.error) {
    console.error(`✖ ${run.status}: ${run.error.message ?? run.error}`);
    console.error("  flight_events is unchanged; flight_events_staging holds the partial build.");
    process.exit(1);
  }
  const output = run.output;
  if (output) {
    for (const stat of output.stats) {
      console.log(`  ${stat.kind.padEnd(14)} ${String(stat.events).padStart(5)} events  ${stat.elapsedMs} ms`);
    }
    console.log(`✔ ${output.total} events published in ${output.elapsedMs} ms`);
    if (output.emptyKinds.length > 0) {
      console.log(`⚠ no events for: ${output.emptyKinds.join(", ")} — check those thresholds`);
    }
  }
  break;
}
