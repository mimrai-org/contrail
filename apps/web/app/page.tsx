import { Opening } from "../components/opening/opening";

/**
 * Dark-first, like the playground: the agent's Artifacts are designed on the
 * near-black canvas, so the chat that hosts them renders in the same theme.
 * The landing is a one-way opening sequence that hands over to the chat.
 */
export default function Home() {
  return (
    <main className="dark min-h-svh bg-black text-foreground">
      <Opening />
    </main>
  );
}
