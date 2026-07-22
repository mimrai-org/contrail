import { and, desc, eq, sql } from "drizzle-orm";

import { getChatDb } from "./client";
import { chatSessions, conversations } from "./schema";

/** onChatStart: create the Conversation row (no-op on replays). */
export async function ensureConversation(input: { chatId: string; visitorId: string }) {
  await getChatDb()
    .insert(conversations)
    .values({ id: input.chatId, visitorId: input.visitorId })
    .onConflictDoNothing();
}

/**
 * onTurnStart: persist the accumulated transcript before streaming begins.
 * Upsert because the row may predate the hooks (or a continuation run may
 * land on a chat created before this feature shipped). `seedTitle` fills the
 * title only when it is still null.
 */
export async function saveTranscript(input: {
  chatId: string;
  visitorId: string;
  messages: unknown[];
  seedTitle?: string;
}) {
  await getChatDb()
    .insert(conversations)
    .values({
      id: input.chatId,
      visitorId: input.visitorId,
      messages: input.messages,
      title: input.seedTitle,
    })
    .onConflictDoUpdate({
      target: conversations.id,
      set: {
        messages: input.messages,
        updatedAt: sql`now()`,
        ...(input.seedTitle !== undefined
          ? { title: sql`coalesce(${conversations.title}, ${input.seedTitle})` }
          : {}),
      },
    });
}

/**
 * onTurnComplete: transcript + session state in ONE transaction. A page load
 * reads both in parallel; splitting the writes lets a refresh land between
 * them and replay the turn's chunks on top of the persisted assistant
 * message (SDK database-persistence warning).
 *
 * UPDATE-gated, not an upsert: deleting a streaming Conversation aborts the
 * turn, but the agent still fires onTurnComplete with the partial reply — an
 * upsert here would resurrect the row the visitor just deleted. If the update
 * hits nothing, the whole turn write is skipped and deleted stays deleted.
 */
export async function completeTurn(input: {
  chatId: string;
  messages: unknown[];
  publicAccessToken: string;
  lastEventId?: string;
}) {
  await getChatDb().transaction(async (tx) => {
    const updated = await tx
      .update(conversations)
      .set({ messages: input.messages, updatedAt: sql`now()` })
      .where(eq(conversations.id, input.chatId))
      .returning({ id: conversations.id });
    if (updated.length === 0) return;
    await tx
      .insert(chatSessions)
      .values({
        id: input.chatId,
        publicAccessToken: input.publicAccessToken,
        lastEventId: input.lastEventId,
      })
      .onConflictDoUpdate({
        target: chatSessions.id,
        set: {
          publicAccessToken: input.publicAccessToken,
          // The cursor is Session-lifetime state: an event without one must
          // never null out the last valid cursor (that forces a full replay
          // and can double-render the final message on resume).
          ...(input.lastEventId !== undefined
            ? { lastEventId: input.lastEventId }
            : {}),
          updatedAt: sql`now()`,
        },
      });
  });
}

/**
 * onChatStart: persist the session PAT as soon as the chat exists, so a
 * refresh during the very first turn hydrates full session state instead of
 * leaning on a fresh mint + full-stream replay. Never touches lastEventId.
 */
export async function saveSessionState(input: {
  chatId: string;
  publicAccessToken: string;
}) {
  await getChatDb()
    .insert(chatSessions)
    .values({ id: input.chatId, publicAccessToken: input.publicAccessToken })
    .onConflictDoUpdate({
      target: chatSessions.id,
      set: { publicAccessToken: input.publicAccessToken, updatedAt: sql`now()` },
    });
}

export async function setTitle(chatId: string, title: string) {
  await getChatDb().update(conversations).set({ title }).where(eq(conversations.id, chatId));
}

export type LoadedConversation =
  | { state: "new" }
  | { state: "foreign" }
  | {
      state: "mine";
      title: string | null;
      messages: unknown[];
      session?: { publicAccessToken: string; lastEventId?: string };
    };

/**
 * Page load. Distinguishes "no row" (fresh chat — fine to mount empty) from
 * "someone else's row" (never mount: the caller must redirect, otherwise a
 * guessed chatId would join a foreign Session).
 */
export async function loadConversation(
  chatId: string,
  visitorId: string,
): Promise<LoadedConversation> {
  const rows = await getChatDb()
    .select({
      ownerId: conversations.visitorId,
      title: conversations.title,
      messages: conversations.messages,
      publicAccessToken: chatSessions.publicAccessToken,
      lastEventId: chatSessions.lastEventId,
    })
    .from(conversations)
    .leftJoin(chatSessions, eq(chatSessions.id, conversations.id))
    .where(eq(conversations.id, chatId))
    .limit(1);

  const row = rows[0];
  if (!row) return { state: "new" };
  if (row.ownerId !== visitorId) return { state: "foreign" };
  return {
    state: "mine",
    title: row.title,
    messages: row.messages,
    session: row.publicAccessToken
      ? { publicAccessToken: row.publicAccessToken, lastEventId: row.lastEventId ?? undefined }
      : undefined,
  };
}

/** Sidebar list — no jsonb column touched; title is always seeded on turn 1. */
export async function listConversations(visitorId: string) {
  return getChatDb()
    .select({
      id: conversations.id,
      title: conversations.title,
      updatedAt: conversations.updatedAt,
    })
    .from(conversations)
    .where(eq(conversations.visitorId, visitorId))
    .orderBy(desc(conversations.updatedAt))
    .limit(50);
}

/** Hard delete, owner-scoped. Cascade removes the session row. */
export async function deleteConversation(chatId: string, visitorId: string): Promise<boolean> {
  const deleted = await getChatDb()
    .delete(conversations)
    .where(and(eq(conversations.id, chatId), eq(conversations.visitorId, visitorId)))
    .returning({ id: conversations.id });
  return deleted.length > 0;
}

/** onSessionChange(null): the Session closed — drop only the session row. */
export async function deleteSessionRow(chatId: string) {
  await getChatDb().delete(chatSessions).where(eq(chatSessions.id, chatId));
}

/** Ownership probe for the token-mint actions (Phase 5 hardening). */
export async function conversationOwner(chatId: string): Promise<string | null> {
  const rows = await getChatDb()
    .select({ visitorId: conversations.visitorId })
    .from(conversations)
    .where(eq(conversations.id, chatId))
    .limit(1);
  return rows[0]?.visitorId ?? null;
}
