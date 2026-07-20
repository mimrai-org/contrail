"use server";

import { auth } from "@trigger.dev/sdk";
import { chat } from "@trigger.dev/sdk/ai";

/**
 * The two server actions the chat transport needs.
 *
 * Both exist so the environment secret key never reaches the browser:
 * startChatSession creates the session server-side, mintChatAccessToken issues
 * a token scoped to a single chat.
 */
export const startChatSession = chat.createStartSessionAction("contrail-agent");

export async function mintChatAccessToken(chatId: string) {
  return auth.createPublicToken({
    scopes: {
      read: { sessions: chatId },
      write: { sessions: chatId },
    },
    expirationTime: "1h",
  });
}
