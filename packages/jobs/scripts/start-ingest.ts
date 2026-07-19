import { tasks } from "@trigger.dev/sdk";
import type { ingestLive } from "../src/trigger/ingest-live";

// Arranca la cadena de ingesta. Requiere TRIGGER_SECRET_KEY en el entorno
// (bun carga .env/.env.local de este directorio automáticamente) y el
// `trigger.dev dev` corriendo si es el entorno dev.
const handle = await tasks.trigger<typeof ingestLive>("ingest-live", {});
console.log(`Run de ingesta encolado: ${handle.id}`);
