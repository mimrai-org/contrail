import { queues } from "@trigger.dev/sdk";
import { listActiveChainRuns } from "../src/chain-control";

// Resumes the ingest-live queue (left Paused since ADR-0006 so prod would
// not burn compute against an unreachable OpenSky). Any queued chain run
// starts on its own; if none survives, the watchdog revives the chain within
// 5 min. Requires TRIGGER_SECRET_KEY in the environment (bun loads
// .env/.env.local from this directory automatically).
const queue = await queues.resume({ type: "task", name: "ingest-live" });
console.log(
  `Queue ${queue.name}: paused=${queue.paused} queued=${queue.queued} running=${queue.running}`,
);

const active = await listActiveChainRuns();
console.log(
  active.length > 0
    ? `Live chain run(s): ${active.map((run) => run.id).join(", ")}`
    : "No live chain run yet — the watchdog starts one within 5 min.",
);
