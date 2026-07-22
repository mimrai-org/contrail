"use server";

import {
  conversationOwner,
  deleteConversation,
  deleteSessionRow,
  listConversations,
} from "@repo/chat-store";
import { auth, sessions } from "@trigger.dev/sdk";
import { chat } from "@trigger.dev/sdk/ai";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { VISITOR_COOKIE } from "../lib/visitor-cookie";

/**
 * The two server actions the chat transport needs.
 *
 * Both exist so the environment secret key never reaches the browser:
 * startChatSession creates the session server-side, mintChatAccessToken issues
 * a token scoped to a single chat. Both refuse chats owned by another Visitor
 * — ids are unguessable UUIDs, but a leaked URL should not hand out tokens.
 */
const startSessionAction = chat.createStartSessionAction("contrail-agent");

export async function startChatSession(
  params: Parameters<typeof startSessionAction>[0],
) {
  await assertChatAccess(params.chatId);
  return startSessionAction(params);
}

export async function mintChatAccessToken(chatId: string) {
  await assertChatAccess(chatId);
  return auth.createPublicToken({
    scopes: {
      read: { sessions: chatId },
      write: { sessions: chatId },
    },
    expirationTime: "1h",
  });
}

async function currentVisitorId(): Promise<string | null> {
  return (await cookies()).get(VISITOR_COOKIE)?.value ?? null;
}

/** Unknown chats pass (row appears on first message); foreign chats never. */
async function assertChatAccess(chatId: string) {
  const owner = await conversationOwner(chatId);
  if (owner === null) return;
  const visitorId = await currentVisitorId();
  if (owner !== visitorId) throw new Error("Conversation belongs to another visitor");
}

/**
 * Transport cleanup (onSessionChange with null): the Session closed, so the
 * PAT + resume cursor row is dead weight. Never touches the Conversation.
 */
export async function clearSessionState(chatId: string) {
  const visitorId = await currentVisitorId();
  if (!visitorId) return;
  const owner = await conversationOwner(chatId);
  if (owner !== null && owner !== visitorId) return;
  await deleteSessionRow(chatId);
}

/** The drawer's "Recents" list, fetched fresh on every open. */
export async function listMyConversations() {
  const visitorId = await currentVisitorId();
  if (!visitorId) return [];
  return listConversations(visitorId);
}

/**
 * Sidebar delete: hard-remove the Conversation (cascade drops session state),
 * then close the Trigger Session best-effort so future appends are rejected.
 * The caller stops any in-flight generation first (stopGeneration).
 */
export async function removeConversation(chatId: string) {
  const visitorId = await currentVisitorId();
  if (!visitorId) return { ok: false as const };
  const deleted = await deleteConversation(chatId, visitorId);
  if (!deleted) return { ok: false as const };
  try {
    await sessions.close(chatId, { reason: "conversation deleted by visitor" });
  } catch {
    // Session may never have been started (row seeded but chat unused) or is
    // already closed — the Postgres delete is the source of truth for the UI.
  }
  revalidatePath("/chat", "layout");
  return { ok: true as const };
}
