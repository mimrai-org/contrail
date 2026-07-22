import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { loadConversation } from "@repo/chat-store";
import type { contrailAgent } from "@repo/jobs/agent";
import type { InferChatUIMessage } from "@trigger.dev/sdk/chat/react";

import { ChatScreen } from "../../../components/chat-screen";
import { VISITOR_COOKIE } from "../../../lib/visitor-cookie";

type ContrailMessage = InferChatUIMessage<typeof contrailAgent>;

/**
 * A Conversation by URL: refresh, sidebar click, deep link. Loads the
 * transcript and the live session state (PAT + resume cursor) server-side so
 * the chat mounts already hydrated and — if a turn is mid-stream — resumes it.
 * An unknown id mounts an empty chat for that id: that is New chat; the row
 * appears on the first message via onChatStart.
 */
export default async function ChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const visitorId = (await cookies()).get(VISITOR_COOKIE)?.value;
  if (!visitorId) redirect("/");

  const loaded = await loadConversation(id, visitorId);
  // Someone else's Conversation — never mount it (a guessed id would join a
  // foreign Session). Back to the landing.
  if (loaded.state === "foreign") redirect("/");

  const initialMessages =
    loaded.state === "mine" ? (loaded.messages as ContrailMessage[]) : undefined;

  return (
    <main className="dark h-svh bg-black text-foreground">
      <ChatScreen
        chatId={id}
        visitorId={visitorId}
        initialMessages={initialMessages}
        initialSession={loaded.state === "mine" ? loaded.session : undefined}
      />
    </main>
  );
}
