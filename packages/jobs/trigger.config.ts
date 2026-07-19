import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  // El project ref no es secreto; el CLI evalúa este fichero antes de cargar
  // los .env, así que va literal como en los docs oficiales.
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
