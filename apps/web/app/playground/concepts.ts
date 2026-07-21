/** Registry of visual concepts being auditioned before they become Artifacts. */
export interface PlaygroundConcept {
  slug: string;
  title: string;
  description: string;
  /** The Artifact (or Artifact fragment) this concept is auditioning for. */
  artifact: string;
}

export const CONCEPTS: PlaygroundConcept[] = [
  {
    slug: "opening",
    title: "Opening",
    description:
      "Pre-chat landing: a software-rendered ASCII aircraft you can drag, a scroll-driven launch, and a handover to the chat.",
    artifact: "Landing / pre-chat opening",
  },
  {
    slug: "flight-card",
    title: "Flight card",
    description:
      "Stacked-panel flight detail: route, schedule, progress arc and aircraft data.",
    artifact: "Plane detail / Livemap selection",
  },
  {
    slug: "trajectory",
    title: "Trajectory",
    description:
      "One aircraft's flown path, its altitude profile, and the detected events marked on both.",
    artifact: "Trajectory (static layer)",
  },
  {
    slug: "swarm",
    title: "Flight swarm",
    description:
      "Every flight of a real day as a moving dot — two days on one clock, April 2019 vs April 2020.",
    artifact: "FlightSwarm / COVID replay",
  },
];
