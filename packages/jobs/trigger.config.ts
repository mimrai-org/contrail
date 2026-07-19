import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  // The project ref is not a secret; the CLI evaluates this file before
  // loading .env files, so it goes literal as in the official docs.
  project: "proj_zoaucwteahvcjhxaiyet",
  dirs: ["./src/trigger"],
  maxDuration: 600,
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      factor: 2,
      minTimeoutInMs: 1_000,
      maxTimeoutInMs: 10_000,
      randomize: true,
    },
  },
});
