/**
 * Client-minted Conversation id — it doubles as the Trigger Session
 * externalId, so it must never start with the reserved "session_" prefix.
 * UUID-derived: sidebar URLs are shareable, so ids must not be guessable.
 */
export function newChatId(): string {
  return `chat_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
}
