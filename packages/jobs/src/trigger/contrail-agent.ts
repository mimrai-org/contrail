import { componentReference, systemPrompt } from "@repo/agent/prompt";
import { tools, type ContrailUIMessage } from "@repo/agent/tools";
import {
  completeTurn,
  ensureConversation,
  saveSessionState,
  saveTranscript,
  setTitle,
} from "@repo/chat-store";
import { queryEventExtent } from "@repo/db";
import { chat } from "@trigger.dev/sdk/ai";
import { gateway, generateText, stepCountIs, streamText } from "ai";
import { z } from "zod";

/** First text part of the first user message, truncated for the sidebar. */
function seedTitle(uiMessages: ContrailUIMessage[]): string | undefined {
  const firstUser = uiMessages.find((m) => m.role === "user");
  const part = firstUser?.parts.find((p) => p.type === "text");
  const text = part?.text.trim();
  if (!text) return undefined;
  return text.length > 64 ? `${text.slice(0, 61)}…` : text;
}

/**
 * Deferred via chat.defer after the first turn: title quality is not worth
 * stream latency, and a failure just leaves the seeded truncation in place.
 * Same gateway slug as the agent's fallback model — the one slug we know the
 * project's gateway serves.
 */
async function refineTitle(chatId: string, uiMessages: ContrailUIMessage[]) {
  try {
    const question = seedTitle(uiMessages);
    if (!question) return;
    const { text } = await generateText({
      model: gateway("xai/grok-4.5"),
      prompt: `A visitor opened an air-traffic analytics chat with: "${question}". Write a 3-6 word sidebar title for the conversation. Title only — no quotes, no punctuation at the end.`,
    });
    const title = text.trim().replace(/^["'“]+|["'”]+$/g, "");
    if (title) await setTitle(chatId, title.length > 64 ? `${title.slice(0, 61)}…` : title);
  } catch {
    // Best-effort by design: the seeded truncation stays, and a rejected
    // deferred promise must not surface as an unhandled error.
  }
}

/**
 * Models are reached through the Vercel AI Gateway, authenticated by
 * AI_GATEWAY_API_KEY — no per-provider key lives in this project.
 *
 * `gateway` is handed to toStreamTextOptions() as the registry: it already
 * exposes languageModel(id), which is the whole interface the SDK asks for, so
 * createProviderRegistry() would only add a second prefix to strip. Prompt
 * model strings are therefore ordinary gateway slugs ("anthropic/claude-sonnet-5"),
 * which is also what a dashboard override has to type.
 */

/**
 * The Contrail chat agent.
 *
 * Composition only — the tools come from @repo/agent, the system prompt is
 * assembled there from @repo/ui's generated component spec. This file exists in
 * packages/jobs because that is where the Trigger.dev project's trigger.config
 * lives, so the agent deploys alongside the ingestion chain as one project.
 *
 * The agent answers in prose and emits fenced openui-lang when a visual earns
 * its place. That lang rides the ordinary assistant text stream — there is no
 * artifact tool call — and apps/web renders it with @openuidev/react-lang.
 */
/**
 * withUIMessage pins the message type so the `data-step` progress parts the
 * tools emit are typed on the client too — apps/web narrows useChat with
 * InferChatUIMessage<typeof contrailAgent> and gets them for free.
 */
export const contrailAgent = chat.withUIMessage<ContrailUIMessage>().agent({
  id: "contrail-agent",
  idleTimeoutInSeconds: 300,

  // Declared on the config as well as handed to streamText below: without this,
  // each tool's output is re-stringified into the prompt when history is
  // re-converted on later turns instead of going through toModelOutput.
  tools,

  // The anonymous Visitor (CONTEXT.md) that owns the Conversation rows the
  // sidebar lists. Sent by the transport on every request.
  clientDataSchema: z.object({ visitorId: z.string() }),

  onChatStart: async ({ chatId, chatAccessToken, clientData }) => {
    await ensureConversation({ chatId, visitorId: clientData.visitorId });
    // Session state exists from message one: a refresh during the first turn
    // hydrates a real PAT instead of leaning on mint + full-stream replay.
    await saveSessionState({ chatId, publicAccessToken: chatAccessToken });
    // Resolves the latest prompt version, or a dashboard override, once per
    // chat. chat.toStreamTextOptions() then picks up the system text, the model
    // and the telemetry that links model spans to this prompt.
    // The retained-event span as of chat start, read once. The window-check
    // tool re-reads the live extent per call, so this is a snapshot the model
    // reasons against, not the enforcement boundary — it can lag slightly as the
    // history grows mid-chat without ever contradicting the tool.
    const extent = await queryEventExtent();
    const eventsRange = extent
      ? `${extent.from} to ${extent.to}`
      : "none yet — no flight events have been detected over the ingested data so far";
    const resolved = await systemPrompt.resolve({
      componentReference: componentReference(),
      // The model has no clock, and the analyst's whole job is anchored to
      // dates: without this it cannot resolve "this afternoon" and refuses
      // questions the events can actually answer.
      //
      // Fixed at chat start rather than per turn, deliberately. The system
      // prompt is the highest-value prompt-caching target and only pays off
      // while it is byte-identical across turns, so a timestamp that ticked
      // every turn would invalidate the cache for a precision nothing needs —
      // resolving "this afternoon" does not care about elapsed minutes. The 300 s
      // idle timeout keeps a session short enough that the snapshot stays honest.
      now: new Date().toISOString(),
      eventsRange,
    });
    chat.prompt.set(resolved);
  },

  onTurnStart: async ({ chatId, uiMessages, clientData }) => {
    // Awaited on purpose — the stream does not start until this resolves, which
    // is what makes the user message durable before chunks flow. chat.defer here
    // would lose the message on a mid-stream refresh (SDK database-persistence).
    await saveTranscript({
      chatId,
      // Optional on turn hooks (backend-injected messages carry no clientData);
      // the fallback only ever lands if the row doesn't exist yet — upserts
      // never overwrite the owner set by onChatStart. Derived per chat, never
      // a shared constant, so identity can't collapse across visitors.
      visitorId: clientData?.visitorId ?? `anon-${chatId}`,
      messages: uiMessages,
      seedTitle: seedTitle(uiMessages),
    });
  },

  onTurnComplete: async ({ chatId, uiMessages, chatAccessToken, lastEventId }) => {
    // Transcript + session state land in one transaction: the next page load
    // reads both in parallel, and a stale lastEventId next to fresh messages
    // would replay this turn's chunks on top of the persisted assistant reply.
    // UPDATE-gated inside: if the visitor deleted the chat mid-turn, this
    // write skips instead of resurrecting the row.
    await completeTurn({
      chatId,
      messages: uiMessages,
      publicAccessToken: chatAccessToken,
      lastEventId,
    });
    if (uiMessages.filter((m) => m.role === "user").length === 1) {
      chat.defer(refineTitle(chatId, uiMessages));
    }
  },

  run: async ({ messages, tools, signal }) => {
    return streamText({
      // Fallback only — placed before the spread so the resolved prompt's
      // model (including any dashboard override) wins when set.
      model: gateway("xai/grok-4.5"),
      // Must be spread FIRST. It wires prepareStep behind compaction, steering
      // and background injection, injects the system prompt, resolves the
      // registry model and adds telemetry. Omitting it makes all of that
      // silently no-op.
      ...chat.toStreamTextOptions({ registry: gateway, tools }),
      messages,
      stopWhen: stepCountIs(10),
      abortSignal: signal,
    });
  },
});
