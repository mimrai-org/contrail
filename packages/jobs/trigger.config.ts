import { defineConfig } from "@trigger.dev/sdk";

// El project ref no es secreto, pero aún no existe en el repo: se lee de
// packages/jobs/.env(.local), que el CLI carga automáticamente en dev.
const project = process.env.TRIGGER_PROJECT_REF;
if (!project) {
  throw new Error(
    "Falta TRIGGER_PROJECT_REF (proj_...) — añádelo a packages/jobs/.env.local",
  );
}

export default defineConfig({
  project,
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
