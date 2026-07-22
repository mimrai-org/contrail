import { index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * A Conversation (CONTEXT.md § Conversations): the user-visible chat thread.
 * `messages` is the serialized UIMessage[] transcript — UI-only; the model's
 * context is rebuilt by Trigger.dev's internal session snapshot (ADR-0008).
 */
export const conversations = pgTable(
  "conversations",
  {
    id: text("id").primaryKey(), // = chatId
    visitorId: text("visitor_id").notNull(),
    title: text("title"), // truncated first message, then LLM-refined
    messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversations_visitor_recency").on(t.visitorId, t.updatedAt)],
);

/**
 * Live Session state for the transport (SDK database-persistence pattern):
 * a session-scoped PAT plus the SSE resume cursor. Written atomically with
 * the transcript on turn completion; deleted when the Session closes.
 */
export const chatSessions = pgTable("chat_sessions", {
  id: text("id")
    .primaryKey()
    .references(() => conversations.id, { onDelete: "cascade" }),
  publicAccessToken: text("public_access_token").notNull(),
  lastEventId: text("last_event_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
