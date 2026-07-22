import type { Metadata } from "next";

import { Opening } from "../../../components/opening/opening";

export const metadata: Metadata = {
  title: "Opening — contrail",
  description:
    "Pre-chat landing: an ASCII-rendered 3D aircraft, a scroll-driven launch sequence, and a handover to the chat.",
};

/** Audition page for the same component the home page ships. */
export default function OpeningPage() {
  return <Opening visitorId="playground" />;
}
