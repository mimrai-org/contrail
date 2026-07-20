/**
 * Emits the OpenUI component spec consumed by @repo/agent.
 *
 * This is the handover across the package boundary: @repo/ui owns the React
 * implementations and their prop schemas, @repo/agent owns the prompt guidance
 * it wraps around them. Only this JSON crosses, which is what keeps React out
 * of the Trigger.dev task's dependency graph.
 *
 * Run via `bun run generate:spec`; turbo wires it ahead of any dependent build.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { contrailLibrary } from "@repo/ui/openui/library";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "generated", "spec.json");

await mkdir(dirname(out), { recursive: true });
await writeFile(out, `${JSON.stringify(contrailLibrary.toSpec(), null, 2)}\n`);

console.log(
  `Wrote ${out} (${Object.keys(contrailLibrary.components).length} components)`,
);
