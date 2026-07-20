"use client";

import { useChat } from "@ai-sdk/react";
import { Renderer } from "@openuidev/react-lang";
import { contrailLibrary } from "@repo/ui/openui";
import {
  useTriggerChatTransport,
  type InferChatUIMessage,
} from "@trigger.dev/sdk/chat/react";
import { useMemo, useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

// Type-only: erased at compile time, so the Trigger task never enters the
// client bundle. It is what makes tool parts and data parts typed end to end.
import type { contrailAgent } from "@repo/jobs/agent";
import { mintChatAccessToken, startChatSession } from "../app/actions";
import { splitResponse } from "../lib/split-response";

type ContrailMessage = InferChatUIMessage<typeof contrailAgent>;

/** Stable per browser session so a reload rejoins the same chat. */
function useChatId() {
  const [chatId] = useState(
    () => `chat_${Math.random().toString(36).slice(2, 10)}`,
  );
  return chatId;
}

export function Chat() {
  const chatId = useChatId();

  const transport = useTriggerChatTransport<typeof contrailAgent>({
    task: "contrail-agent",
    accessToken: ({ chatId }) => mintChatAccessToken(chatId),
    startSession: ({ chatId, clientData }) =>
      startChatSession({ chatId, clientData }),
  });

  const { messages, sendMessage, stop, status } = useChat<ContrailMessage>({
    id: chatId,
    transport,
  });

  const [draft, setDraft] = useState("");
  const busy = status === "streaming" || status === "submitted";

  return (
    <div className="mx-auto flex h-dvh w-full max-w-3xl flex-col gap-4 p-4">
      <div className="flex-1 space-y-6 overflow-y-auto">
        {messages.map((message) => (
          <Message
            key={message.id}
            message={message}
            streaming={busy}
            onAsk={sendMessage}
          />
        ))}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          sendMessage({ text: draft });
          setDraft("");
        }}
      >
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="What's flying over Florida right now?"
        />
        {busy ? (
          <Button type="button" variant="secondary" onClick={() => stop()}>
            Stop
          </Button>
        ) : (
          <Button type="submit">Ask</Button>
        )}
      </form>
    </div>
  );
}

function Message({
  message,
  streaming,
  onAsk,
}: {
  message: ContrailMessage;
  streaming: boolean;
  onAsk: (message: { text: string }) => void;
}) {
  // Assistant text arrives as one or more text parts; concatenate before
  // splitting so a fence spanning two chunks is still recognised.
  const raw = useMemo(
    () =>
      message.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join(""),
    [message.parts],
  );

  const { text, lang } = useMemo(() => splitResponse(raw), [raw]);

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="bg-primary text-primary-foreground max-w-[80%] rounded-lg px-3 py-2 text-sm">
          {raw}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {text ? <p className="text-sm leading-relaxed">{text}</p> : null}
      {lang ? (
        <Renderer
          response={lang}
          library={contrailLibrary}
          // Re-parses on every chunk; completed lines render immediately and
          // unresolved references fill in as their statements arrive.
          isStreaming={streaming}
          // Selections inside a component (clicking an aircraft) come back as
          // an action and become an ordinary chat turn — no typing a callsign.
          onAction={(event) => {
            if (event.humanFriendlyMessage) {
              onAsk({ text: event.humanFriendlyMessage });
            }
          }}
        />
      ) : null}
    </div>
  );
}
