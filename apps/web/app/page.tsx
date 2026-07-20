import { Chat } from "../components/chat";

/**
 * Dark-first, like the playground: the agent's Artifacts are designed on the
 * near-black canvas, so the chat that hosts them renders in the same theme.
 */
export default function Home() {
  return (
    <main className="dark min-h-svh bg-background text-foreground">
      <Chat />
    </main>
  );
}
