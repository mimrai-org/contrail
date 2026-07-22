"use client";

import { ArrowUpIcon, Volume2, VolumeX } from "lucide-react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@repo/ui/components/input-group";

import Link from "next/link";

import { newChatId } from "../../lib/chat-id";
import { Chat } from "../chat";
import { ConversationSidebar } from "../conversation-sidebar";
import { AsciiPlane } from "./ascii-plane";

/** Same prompts the real chat suggests — the opening hands over to it. */
const SUGGESTIONS = [
  "What's flying over Florida right now?",
  "Where is traffic concentrated right now?",
  "Track the highest aircraft in the sky",
  "Compare the best and worst moments of the COVID era",
];

/**
 * Synthesised turbine rumble: looped brown noise through a lowpass that opens
 * with scroll progress. No audio assets, and nothing plays until the visitor
 * opts in (autoplay policy would block it anyway).
 */
function useEngineRumble(progress: MotionValue<number>) {
  const [on, setOn] = useState(false);
  const audioRef = useRef<{
    ctx: AudioContext;
    filter: BiquadFilterNode;
    gain: GainNode;
  } | null>(null);

  const toggle = () => {
    if (audioRef.current) {
      const { ctx } = audioRef.current;
      void ctx.close();
      audioRef.current = null;
      setOn(false);
      return;
    }
    const ctx = new AudioContext();
    const seconds = 2;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = lastOut * 3.5;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 260;
    const gain = ctx.createGain();
    gain.gain.value = 0.055;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
    audioRef.current = { ctx, filter, gain };
    setOn(true);
  };

  /** Long fade to silence — the aircraft leaves, the chat works in quiet.
   *  The lowpass closes alongside the volume so the engine reads as
   *  receding into the distance rather than being switched off. */
  const stop = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audioRef.current = null;
    setOn(false);
    const t = audio.ctx.currentTime;
    audio.gain.gain.setValueAtTime(audio.gain.gain.value, t);
    audio.gain.gain.exponentialRampToValueAtTime(0.0001, t + 4.5);
    audio.filter.frequency.setValueAtTime(audio.filter.frequency.value, t);
    audio.filter.frequency.linearRampToValueAtTime(140, t + 4.5);
    setTimeout(() => void audio.ctx.close(), 5000);
  };

  useMotionValueEvent(progress, "change", (p) => {
    const audio = audioRef.current;
    if (!audio) return;
    // Spooling up: the throttle follows the launch sequence.
    audio.filter.frequency.value = 260 + p * 900;
    audio.gain.gain.value = 0.055 + p * 0.075;
  });

  return { on, toggle, stop };
}

export function Opening({ visitorId }: { visitorId: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [locked, setLocked] = useState(false);
  // Once set, the journey chrome yields to the real chat; the text becomes
  // the visitor's first message.
  const [chatText, setChatText] = useState<string | null>(null);
  // Minted at mount: the handover claims /chat/[id] for it, so a refresh
  // lands on the persisted conversation instead of replaying the opening.
  const [chatId] = useState(newChatId);

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ["start start", "end end"],
  });
  const smoothed = useSpring(scrollYProgress, {
    stiffness: 90,
    damping: 24,
    mass: 0.5,
  });

  const seal = () => {
    setLocked(true);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  // The takeoff is driven by document scroll (the `h-[320vh]` track below).
  // Once sealed, that scroll has served its purpose — but the document stays
  // natively scrollable, leaving a dead scrollbar that travels nowhere beside
  // the real messages scroller. Pin the document so the scroller is the only
  // thing that scrolls in the chat phase.
  useEffect(() => {
    if (!locked) return;
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = prev;
    };
  }, [locked]);

  // One-way journey: `progress` mirrors the spring until the sequence lands,
  // then freezes at 1 forever. Collapsing the scroll track below makes the
  // takeoff irreversible — practically a page change, there is no way back.
  const progress = useMotionValue(0);
  useMotionValueEvent(smoothed, "change", (v) => {
    if (locked) return;
    if (v >= 0.99) {
      progress.set(1);
      seal();
      return;
    }
    progress.set(v);
  });

  /** Backdrop dimmer for the chat phase (read by the render loop). */
  const backdropFade = useMotionValue(1);

  /** Chat scroller's scrollTop, fed to the star field for its parallax pan. */
  const chatScroll = useMotionValue(0);

  const {
    on: soundOn,
    toggle: toggleSound,
    stop: stopSound,
  } = useEngineRumble(progress);

  /** Hand the keys to the chat: seal the scroll, finish the flight, dim the
   *  backdrop, and let `Chat` send the visitor's text as its first message. */
  const handover = (text: string) => {
    if (chatText !== null) return;
    seal();
    void animate(progress, 1, { duration: 0.8, ease: "easeInOut" });
    void animate(backdropFade, 0, { duration: 2, ease: "easeInOut" });
    stopSound();
    // Shallow URL claim — no navigation, nothing remounts, the opening's
    // dimmed sky stays behind the chat. Refresh/deep-link hits the real
    // /chat/[id] page, which skips the opening entirely.
    window.history.pushState(null, "", `/chat/${chatId}`);
    setChatText(text);
  };

  // Hero block bows out as the launch sequence takes over.
  const heroOpacity = useTransform(progress, [0.04, 0.22], [1, 0]);
  const heroY = useTransform(progress, [0.04, 0.22], [0, -48]);
  const heroScale = useTransform(progress, [0.04, 0.22], [1, 0.95]);
  const badgeOpacity = useTransform(progress, [0, 0.08], [1, 0]);
  const launchOpacity = useTransform(
    progress,
    [0.24, 0.34, 0.55, 0.66],
    [0, 1, 1, 0],
  );
  const chatOpacity = useTransform(progress, [0.68, 0.9], [0, 1]);
  const chatY = useTransform(progress, [0.68, 0.9], [80, 0]);
  const chatPointer = useTransform(progress, (v) =>
    v > 0.7 ? ("auto" as const) : ("none" as const),
  );
  const inChat = chatText !== null;

  return (
    <div
      ref={trackRef}
      className={locked ? "relative h-svh bg-black" : "relative h-[320vh] bg-black"}
    >
      <div
        className={
          locked
            ? "fixed inset-0 z-50 h-svh overflow-hidden bg-black"
            : "sticky top-0 h-svh overflow-hidden"
        }
      >
        {/* Hero type sits *behind* the aircraft: the ASCII canvas paints over
            the letterforms, so the plane crosses in front of the title. */}
        <motion.div
          style={{ opacity: heroOpacity, y: heroY, scale: heroScale }}
          className="pointer-events-none absolute inset-x-0 top-[11svh] flex flex-col items-center px-6 text-center"
        >
          <span className="flex w-full max-w-xs items-center gap-4 sm:max-w-sm">
            <span className="h-px flex-1 bg-white/25" />
            <span className="font-mono text-xs font-semibold tracking-[0.5em] text-neutral-300 uppercase">
              contrail
            </span>
            <span className="h-px flex-1 bg-white/25" />
          </span>
          <h1
            style={{ fontFamily: "var(--font-pixel), var(--font-geist-mono), monospace" }}
            className="mt-4 text-[clamp(3.5rem,15.5vw,15rem)] leading-[0.95] text-neutral-100 uppercase select-none"
          >
            Contrail
          </h1>
          <p className="mt-5 max-w-md text-base font-medium text-neutral-300 sm:text-lg">
            Live flight tracking, one question at a time.
          </p>
        </motion.div>

        <AsciiPlane
          progress={progress}
          fade={backdropFade}
          parallax={chatScroll}
          className="absolute inset-0 h-full w-full"
        />

        {/* Powered-by credit — journey chrome, retired with the handover
            (the sky must be all the chat gets). */}
        <motion.span
          animate={{ opacity: inChat ? 0 : 1 }}
          className="absolute bottom-9 left-6 z-40 hidden font-mono text-[11px] font-medium tracking-[0.25em] text-neutral-400 uppercase sm:block"
        >
          powered by clickhouse &amp; trigger
        </motion.span>

        {/* Nav links — journey chrome too: they retire with the handover and
            live on as icon buttons in the conversations drawer's footer. */}
        <motion.nav
          animate={{ opacity: inChat ? 0 : 1 }}
          style={{ pointerEvents: inChat ? "none" : "auto" }}
          className="absolute right-6 bottom-9 z-40 hidden items-center gap-3 font-mono text-[11px] font-medium tracking-[0.25em] uppercase sm:flex"
        >
          <Link
            href="/docs"
            className="text-neutral-400 transition-colors hover:text-neutral-100"
          >
            docs
          </Link>
          <span aria-hidden className="text-neutral-700">
            ·
          </span>
          <a
            href="https://github.com/mimrai-org/contrail"
            target="_blank"
            rel="noreferrer"
            className="text-neutral-400 transition-colors hover:text-neutral-100"
          >
            github
          </a>
          <span aria-hidden className="text-neutral-700">
            ·
          </span>
          <Link
            href="/playground"
            className="text-neutral-400 transition-colors hover:text-neutral-100"
          >
            playground
          </Link>
        </motion.nav>

        {/* Sound toggle — journey chrome, retired with the handover. */}
        <motion.div
          animate={{ opacity: inChat ? 0 : 1 }}
          style={{ pointerEvents: inChat ? "none" : "auto" }}
          className="absolute top-6 left-6 z-20 sm:top-8 sm:left-8"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleSound}
            aria-pressed={soundOn}
            aria-label={soundOn ? "Mute engine sound" : "Enable engine sound"}
            className="rounded-full border border-white/10 text-neutral-400 hover:text-neutral-100"
          >
            {soundOn ? <Volume2 /> : <VolumeX />}
          </Button>
        </motion.div>

        {/* Scroll invitation. */}
        <motion.div
          style={{ opacity: badgeOpacity }}
          className="pointer-events-none absolute inset-x-0 bottom-[9svh] flex flex-col items-center gap-3"
        >
          <span className="animate-pulse border border-white/25 bg-black/60 px-4 py-2 font-mono text-xs font-semibold tracking-[0.35em] text-neutral-200 uppercase">
            scroll to launch
          </span>
          <span className="font-mono text-[10px] font-medium tracking-[0.3em] text-neutral-400 uppercase">
            drag the aircraft · best experienced with sound
          </span>
        </motion.div>

        {/* Mid-sequence callout. */}
        <motion.div
          style={{ opacity: launchOpacity }}
          className="pointer-events-none absolute inset-x-0 top-[16svh] flex justify-center"
        >
          <span className="border border-amber-200/30 bg-black/60 px-4 py-2 font-mono text-xs font-semibold tracking-[0.35em] text-amber-200 uppercase">
            launch sequence initiated
          </span>
        </motion.div>

        {/* Final keyframe: the composer IS the chat — whatever the visitor
            types here becomes their first message. */}
        <AnimatePresence>
          {!inChat ? (
            <motion.div
              exit={{ opacity: 0, y: -24, transition: { duration: 0.35 } }}
              style={{ opacity: chatOpacity, y: chatY, pointerEvents: chatPointer }}
              className="absolute inset-x-0 bottom-[7svh] px-6"
            >
              <div className="mx-auto w-full max-w-xl">
                <h2 className="text-center text-2xl font-semibold text-neutral-100 sm:text-3xl">
                  How can I help you today?
                </h2>
                <p className="mt-2 text-center text-base text-neutral-400">
                  Ask anything about the sky.
                </p>
                <form
                  className="mt-6"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (draft.trim()) handover(draft.trim());
                  }}
                >
                  <InputGroup className="rounded-3xl border-transparent bg-neutral-900 shadow-lg">
                    <InputGroupTextarea
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          if (draft.trim()) handover(draft.trim());
                        }
                      }}
                      placeholder="Ask anything about the sky"
                      rows={1}
                      className="min-h-11 resize-none px-4 pt-3"
                    />
                    <InputGroupAddon align="block-end" className="px-2.5 pb-2">
                      <span className="flex-1" />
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
                    </InputGroupAddon>
                  </InputGroup>
                </form>
                <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                  {SUGGESTIONS.map((suggestion) => (
                    <Button
                      key={suggestion}
                      variant="outline"
                      size="sm"
                      className="rounded-full font-normal text-muted-foreground"
                      onClick={() => handover(suggestion)}
                    >
                      {suggestion}
                    </Button>
                  ))}
                </div>
                <p className="mt-6 text-center font-mono text-[11px] font-medium tracking-[0.35em] text-neutral-500 uppercase">
                  contrail — always on course
                </p>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* The real chat, over the dimmed ASCII sky. */}
        {inChat ? (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="absolute inset-0 z-30"
          >
            <Chat
              chatId={chatId}
              visitorId={visitorId}
              initialText={chatText}
              onViewportScroll={(top) => chatScroll.set(top)}
            />
          </motion.div>
        ) : null}

        {/* Conversations trigger: enters with the chat, in the corner the
            sound toggle vacates as the plane fades. */}
        {inChat ? (
          <ConversationSidebar activeChatId={chatId} appear="synced" />
        ) : null}
      </div>
    </div>
  );
}
