import { createDbClient } from "../src/client";
import { rebuildFlightTracks } from "../src/flight-tracks";

/**
 * Standalone rebuild of flight_tracks for when `flights` is already seeded —
 * the seed script runs this rebuild itself.
 */
const client = createDbClient({ request_timeout: 600_000 });

try {
  console.log("Rebuilding flight_tracks from flights…");
  await rebuildFlightTracks(client);
  console.log("flight_tracks rebuilt.");
} finally {
  await client.close();
}
