import { cookies } from "next/headers";

import { Opening } from "../components/opening/opening";
import { VISITOR_COOKIE } from "../lib/visitor-cookie";

/**
 * Dark-first, like the playground: the agent's Artifacts are designed on the
 * near-black canvas, so the chat that hosts them renders in the same theme.
 * The landing is a one-way opening sequence that hands over to the chat.
 */
export default async function Home() {
  // Minted by proxy.ts on this very request, so it is always present. The
  // fallback (cookie-blocking browsers) is a throwaway per-request identity —
  // never a shared constant that would collapse visitors into one owner.
  const visitorId =
    (await cookies()).get(VISITOR_COOKIE)?.value ?? crypto.randomUUID();
  return (
    <main className="dark min-h-svh bg-black text-foreground">
      <Opening visitorId={visitorId} />
    </main>
  );
}
