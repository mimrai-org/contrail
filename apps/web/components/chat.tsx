"use client";

import { useChat } from "@ai-sdk/react";
import { Renderer } from "@openuidev/react-lang";
import { contrailLibrary } from "@repo/ui/openui";
import {
  useMultiTabChat,
  useTriggerChatTransport,
  type InferChatUIMessage,
} from "@trigger.dev/sdk/chat/react";
import {
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ThinkingOrb, type OrbState } from "thinking-orbs";

import { Bubble, BubbleContent } from "@repo/ui/components/bubble";
import { Button } from "@repo/ui/components/button";
import { Markdown } from "@repo/ui/components/markdown";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group";
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@repo/ui/components/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@repo/ui/components/message-scroller";
import { cn } from "@repo/ui/lib/utils";

// Type-only: erased at compile time, so the Trigger task never enters the
// client bundle. It is what makes tool parts and data parts typed end to end.
import type { contrailAgent } from "@repo/jobs/agent";
import {
  clearSessionState,
  mintChatAccessToken,
  startChatSession,
} from "../app/actions";
import { onStopChat } from "../lib/chat-events";
import { splitResponse } from "../lib/split-response";

type ContrailMessage = InferChatUIMessage<typeof contrailAgent>;

/**
 * One progress line, narrowed out of the message's part union. Derived from the
 * agent's own type rather than redeclared, so the label/status shape cannot
 * drift from what @repo/agent writes.
 */
type StepPart = Extract<
  ContrailMessage["parts"][number],
  { type: "data-step" }
>;

const isStepPart = (part: ContrailMessage["parts"][number]): part is StepPart =>
  part.type === "data-step";

const SUGGESTIONS = [
  "What's flying over Florida right now?",
  "Where is traffic concentrated right now?",
  "Track the highest aircraft in the sky",
  "Compare the best and worst moments of the COVID era",
];

/**
 * Which orb animation a running step shows, by the tool behind it — the verb
 * matches the work: globe scans for sky-wide sweeps, orbits for following
 * flights, a waveform for time series, a scramble-and-solve for explanations,
 * a sash for the airline bands. Unknown tools fall back to `working`.
 */
const ORB_BY_TOOL: Record<string, OrbState> = {
  summarizeAirspace: "searching",
  findAnomalies: "searching",
  summarizeRoutes: "working",
  getFlightTimeline: "working",
  summarizeCovidImpact: "listening",
  summarizeAirlines: "composing",
  explainAnomaly: "solving",
};

/** The chat always sits on the black sky, so the orbs pin to light ink
 *  rather than trusting the visitor's OS colour scheme. */
function StepOrb({ state }: { state: OrbState }) {
  return (
    <ThinkingOrb
      state={state}
      size={20}
      theme="dark"
      aria-hidden
      className="shrink-0"
    />
  );
}

/** Live Session state restored from Postgres for stream resume. */
export type SessionState = { publicAccessToken: string; lastEventId?: string };

export type ChatProps = {
  chatId: string;
  visitorId: string;
  initialMessages?: ContrailMessage[];
  initialSession?: SessionState;
  initialText?: string;
  onViewportScroll?: (scrollTop: number) => void;
};

/**
 * The host owns the chatId: the landing mints a fresh one (and pushes
 * /chat/[id] on handover), the /chat/[id] page reads it from the URL along
 * with the persisted transcript — that is what makes a mid-stream refresh
 * rejoin this same chat instead of orphaning it.
 *
 * `initialText` lets a host (the landing's opening sequence) hand over a
 * first message: it is sent as soon as the chat mounts, exactly once.
 * `onViewportScroll` reports the messages viewport's scrollTop, letting the
 * host parallax whatever it renders behind the chat.
 */
export function Chat(props: ChatProps) {
  // The provider wraps the whole column, not just the message list, so the
  // composer — which lives below the scroller — can re-pin the follow before
  // it appends a turn. autoScroll turns on stick-to-bottom: it starts in
  // `following-bottom` and re-pins on every append and on the last message's
  // growth while streaming, until the user scrolls up (which reveals the
  // scroll-to-end button and releases the follow).
  return (
    <MessageScrollerProvider autoScroll>
      <ChatColumn {...props} />
    </MessageScrollerProvider>
  );
}

function ChatColumn({
  chatId,
  visitorId,
  initialMessages,
  initialSession,
  initialText,
  onViewportScroll,
}: ChatProps) {
  // Config-time only (the transport is created once), so useMemo is plenty.
  const initialSessions = useMemo(
    () => (initialSession ? { [chatId]: initialSession } : undefined),
    [chatId, initialSession],
  );

  const transport = useTriggerChatTransport<typeof contrailAgent>({
    task: "contrail-agent",
    accessToken: ({ chatId }) => mintChatAccessToken(chatId),
    startSession: ({ chatId, clientData }) =>
      startChatSession({ chatId, clientData }),
    clientData: { visitorId },
    sessions: initialSessions,
    onSessionChange: (id, session) => {
      // Session closed — drop the persisted PAT + resume cursor row.
      if (!session) void clearSessionState(id);
    },
    multiTab: true,
  });

  const {
    messages,
    sendMessage,
    stop: aiStop,
    setMessages,
    status,
  } = useChat<ContrailMessage>({
    id: chatId,
    transport,
    messages: initialMessages,
    // Reconnects to the live .out stream on mount; lastEventId (restored via
    // `sessions`) skips chunks this browser already applied. Only meaningful
    // when a conversation exists.
    resume: (initialMessages?.length ?? 0) > 0,
  });

  // Same chat open in another tab → this one goes read-only instead of
  // double-sending. Same-browser only (BroadcastChannel), no-op elsewhere.
  const { isReadOnly } = useMultiTabChat(transport, chatId, messages, setMessages);

  // useChat's stop() does not reach the backend after a resume (the AI SDK
  // doesn't thread its abort signal through reconnectToStream), so pair the
  // transport's explicit stop signal with the local state update.
  const stop = useCallback(() => {
    void transport.stopGeneration(chatId);
    aiStop();
  }, [transport, chatId, aiStop]);

  const { scrollToEnd } = useMessageScroller();

  /**
   * Every outbound turn, from wherever it came: the composer, a suggestion, or
   * a click on an aircraft. Read-only tabs stay silent (multi-tab claim owns
   * the send), and `scrollToEnd` is what makes the send re-pin: the scroller
   * drops to `free-scrolling` on any wheel or touch-drag over the viewport —
   * including one aimed at a map inside a message, which never moves the
   * scroller and so never gets repaired by the scroll handler. Submitting is
   * an unambiguous "show me the answer", so it re-pins before the append
   * lands and the new message then scrolls itself into view.
   */
  const send = useCallback(
    (text: string) => {
      if (isReadOnly) return;
      scrollToEnd({ behavior: "smooth" });
      void sendMessage({ text });
    },
    [isReadOnly, scrollToEnd, sendMessage],
  );

  // The sidebar stops this chat before deleting it (see lib/chat-events.ts).
  useEffect(() => onStopChat(chatId, stop), [chatId, stop]);

  // Ref-guarded so StrictMode's double effect can't send the message twice.
  const sentInitial = useRef(false);
  useEffect(() => {
    if (!initialText || sentInitial.current) return;
    sentInitial.current = true;
    void sendMessage({ text: initialText });
  }, [initialText, sendMessage]);

  const busy = status === "streaming" || status === "submitted";
  // The turn is pending until the assistant's first token lands.
  const waiting =
    status === "submitted" ||
    (status === "streaming" && messages.at(-1)?.role === "user");
  const empty = messages.length === 0;

  return (
    <div className="flex h-dvh w-full flex-col">
      {empty ? (
        // Top counterweight. Paired with the flex-1 spacer below the composer,
        // it is what holds the composer at screen-centre while the chat is
        // empty — the composer is the whole empty state, so nothing renders
        // here beyond the space itself.
        <div aria-hidden className="min-h-0 flex-1" />
      ) : (
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport
            onScroll={(event) =>
              onViewportScroll?.(event.currentTarget.scrollTop)
            }
          >
            <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-10 px-4 py-8">
              {messages.map((message) => (
                <MessageScrollerItem key={message.id} messageId={message.id}>
                  <ChatMessage
                    message={message}
                    streaming={busy}
                    onAsk={send}
                  />
                </MessageScrollerItem>
              ))}
              {waiting ? (
                <MessageScrollerItem>
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    {/* Pre-answer, no tool yet — the model is shaping. */}
                    <StepOrb state="shaping" />
                    Checking the sky…
                  </span>
                </MessageScrollerItem>
              ) : null}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      )}

      {/* `layout` animates the composer's slide from screen-center to the
          bottom when the flex-1 spacer below it unmounts on first submit. */}
      <motion.div
        layout="position"
        transition={{ type: "spring", stiffness: 300, damping: 34 }}
        className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4"
      >
        {isReadOnly ? (
          <p className="pb-2 text-center text-xs text-muted-foreground">
            This chat is active in another tab — read-only here.
          </p>
        ) : null}
        <Composer
          busy={busy}
          readOnly={isReadOnly}
          onStop={stop}
          onSend={send}
        />
        <AnimatePresence>
          {empty ? (
            <motion.div
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.2 }}
              className="flex flex-wrap justify-center gap-1.5 pt-4"
            >
              {SUGGESTIONS.map((suggestion) => (
                <Button
                  key={suggestion}
                  variant="outline"
                  size="sm"
                  className="rounded-full font-normal text-muted-foreground"
                  onClick={() => send(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.div>

      {/* Bottom counterweight: while empty it balances the hero above, holding
          the composer at screen-center. */}
      {empty ? <div aria-hidden className="flex-1" /> : null}
    </div>
  );
}

function Composer({
  busy,
  readOnly = false,
  onSend,
  onStop,
}: {
  busy: boolean;
  readOnly?: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [draft, setDraft] = useState("");

  const submit = () => {
    const text = draft.trim();
    if (!text || busy || readOnly) return;
    onSend(text);
    setDraft("");
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <InputGroup className="rounded-3xl border-transparent bg-card shadow-lg dark:bg-card">
        <InputGroupTextarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={
            readOnly ? "Active in another tab" : "Ask anything about the sky"
          }
          disabled={readOnly}
          rows={1}
          className="min-h-11 resize-none px-4 pt-3"
        />
        <InputGroupAddon align="block-end" className="px-2.5 pb-2">
          <span className="flex-1" />
          {busy ? (
            <InputGroupButton
              size="icon-sm"
              variant="secondary"
              className="rounded-full"
              onClick={onStop}
              aria-label="Stop response"
            >
              <SquareIcon className="size-3 fill-current" />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              className="rounded-full"
              disabled={!draft.trim()}
              aria-label="Send message"
            >
              <ArrowUpIcon />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

/**
 * The agent's progress lines for one turn (spec §7).
 *
 * These arrive as `data-step` parts on the message stream, written by the tool
 * wrapper in @repo/agent. They are streamed but never persisted, so they exist
 * only for the turn that produced them — there is nothing to clear when it
 * ends, and a reloaded conversation shows none of them.
 *
 * A step keyed by its tool call id is rewritten in place as it resolves, so
 * each line changes state rather than stacking a second copy of itself.
 */
function ProgressLines({ steps }: { steps: StepPart[] }) {
  return (
    <ul className="flex flex-col gap-1.5 py-1">
      <AnimatePresence initial={false}>
        {steps.map((step, index) => (
          <motion.li
            key={step.id ?? index}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="flex items-center gap-2 text-sm text-muted-foreground"
          >
            {step.data.status === "running" ? (
              <StepOrb state={ORB_BY_TOOL[step.data.tool] ?? "working"} />
            ) : step.data.status === "failed" ? (
              <XIcon className="size-3.5 shrink-0 text-destructive" />
            ) : (
              <CheckIcon className="size-3.5 shrink-0 opacity-60" />
            )}
            <span
              className={cn(
                step.data.status === "failed" && "text-destructive",
              )}
            >
              {step.data.label}
            </span>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

/** Copy-to-clipboard with a brief check-mark confirmation. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground"
      aria-label="Copy message"
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

function ChatMessage({
  message,
  streaming,
  onAsk,
}: {
  message: ContrailMessage;
  streaming: boolean;
  onAsk: (text: string) => void;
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

  // Typed by InferChatUIMessage: `data-step` and its shape both come from the
  // agent, so a change to StepData surfaces here as a type error.
  const steps = useMemo(
    () => message.parts.filter(isStepPart),
    [message.parts],
  );

  if (message.role === "user") {
    return (
      <Message align="end">
        <MessageContent>
          <Bubble align="end" variant="secondary">
            <BubbleContent className="rounded-2xl px-4 py-2.5">
              {raw}
            </BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    );
  }

  const done = !streaming && Boolean(text);

  // The lines are scaffolding for the answer, so they come down once the answer
  // is standing. A failed step is the exception — it stays, because it explains
  // a gap in what follows.
  const showSteps =
    steps.length > 0 &&
    (streaming || !text || steps.some((step) => step.data.status === "failed"));

  return (
    <Message>
      <MessageContent>
        {showSteps ? <ProgressLines steps={steps} /> : null}
        {text ? (
          <Bubble variant="ghost">
            <BubbleContent className="leading-relaxed">
              <Markdown>{text}</Markdown>
            </BubbleContent>
          </Bubble>
        ) : null}
        {lang ? (
          // A wheel or touch-drag inside a rendered component is aimed at that
          // component — zooming a map, panning a chart — not at the message
          // list. The scroller reads either event on its viewport as intent to
          // stop following the bottom, and a gesture the scroller never
          // actually moved leaves it stuck there, because only a real scroll
          // re-pins it. Keeping those gestures from reaching the viewport is
          // what stops "I zoomed the map" from silently meaning "I scrolled
          // up". Native scrolling is untouched — this only stops React's
          // synthetic bubble, so a wheel over a non-interactive part of a
          // component still scrolls the list, and still re-pins on the way.
          <div
            onWheel={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
          >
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
                  onAsk(event.humanFriendlyMessage);
                }
              }}
            />
          </div>
        ) : null}
        {done ? (
          <MessageFooter className="px-0">
            <CopyButton text={text} />
          </MessageFooter>
        ) : null}
      </MessageContent>
    </Message>
  );
}
