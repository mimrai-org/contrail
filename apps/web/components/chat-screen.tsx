"use client";

import { useMotionValue } from "motion/react";

import { Chat, type ChatProps, type SessionState } from "./chat";
import { ConversationSidebar } from "./conversation-sidebar";
import { AsciiPlane } from "./opening/ascii-plane";

/**
 * Standalone chat host (/chat/[id]): the same starfield sky the landing
 * settles into after handover — AsciiPlane at progress=1 renders no aircraft,
 * just the surviving ~15% of stars with twinkle and scroll parallax — so
 * navigating between the landing chat and any conversation never changes the
 * backdrop. Continuity rule: no visible page-change, ever.
 */
export function ChatScreen({
  chatId,
  visitorId,
  initialMessages,
  initialSession,
}: {
  chatId: string;
  visitorId: string;
  initialMessages?: ChatProps["initialMessages"];
  initialSession?: SessionState;
}) {
  // Frozen at the post-takeoff keyframe; only the parallax input is live.
  const progress = useMotionValue(1);
  const fade = useMotionValue(0);
  const chatScroll = useMotionValue(0);

  return (
    <div className="relative h-svh overflow-hidden">
      <AsciiPlane
        progress={progress}
        fade={fade}
        parallax={chatScroll}
        className="absolute inset-0 h-full w-full"
      />
      <div className="absolute inset-0 z-30">
        <Chat
          chatId={chatId}
          visitorId={visitorId}
          initialMessages={initialMessages}
          initialSession={initialSession}
          onViewportScroll={(top) => chatScroll.set(top)}
        />
      </div>
      <ConversationSidebar activeChatId={chatId} />
    </div>
  );
}
