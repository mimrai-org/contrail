import { componentReference, systemPrompt } from "@repo/agent/prompt";
import { tools, type ContrailUIMessage } from "@repo/agent/tools";
import { chat } from "@trigger.dev/sdk/ai";
import { gateway, stepCountIs, streamText } from "ai";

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

  onChatStart: async () => {
    // Resolves the latest prompt version, or a dashboard override, once per
    // chat. chat.toStreamTextOptions() then picks up the system text, the model
    // and the telemetry that links model spans to this prompt.
    const resolved = await systemPrompt.resolve({
      componentReference: componentReference(),
      // The model has no clock, and the analyst's whole job is anchored to
      // dates: without this it cannot resolve "yesterday afternoon" and refuses
      // questions the Window can actually answer.
      //
      // Fixed at chat start rather than per turn, deliberately. The system
      // prompt is the highest-value prompt-caching target and only pays off
      // while it is byte-identical across turns, so a timestamp that ticked
      // every turn would invalidate the cache for a precision nothing needs —
      // resolving "yesterday" does not care about elapsed minutes. The edge is
      // a chat held open across midnight UTC, which the 300 s idle timeout
      // already makes unreachable.
      now: new Date().toISOString(),
    });
    chat.prompt.set(resolved);
  },

  run: async ({ messages, tools, signal }) => {
    return streamText({
      // Fallback only — placed before the spread so the resolved prompt's
      // model (including any dashboard override) wins when set.
      model: gateway("anthropic/claude-sonnet-5"),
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
