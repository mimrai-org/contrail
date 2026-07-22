import type { Metadata } from "next";
import { cookies } from "next/headers";

import { Opening } from "../../../components/opening/opening";
import { VISITOR_COOKIE } from "../../../lib/visitor-cookie";

export const metadata: Metadata = {
  title: "Opening — contrail",
  description:
    "Pre-chat landing: an ASCII-rendered 3D aircraft, a scroll-driven launch sequence, and a handover to the chat.",
};

/**
 * Audition page for the same component the home page ships. Real Visitor
 * cookie on purpose: a chat handed over from here must belong to you — a
 * literal owner would make it foreign on the very next reload.
 */
export default async function OpeningPage() {
  const visitorId =
    (await cookies()).get(VISITOR_COOKIE)?.value ?? crypto.randomUUID();
  return <Opening visitorId={visitorId} />;
}
