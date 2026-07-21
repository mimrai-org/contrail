"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { advanceClock, type PlaybackSpeed } from "@repo/ui/openui/playback";

export interface PlaybackState {
  /** Current position, epoch seconds. Equal to `start` before playback begins. */
  clock: number;
  playing: boolean;
  speed: PlaybackSpeed;
  /** Play, pause, or replay from the top once the end has been reached. */
  toggle: () => void;
  setSpeed: (speed: PlaybackSpeed) => void;
  /** Jump to an instant, clamped to the path. Playback continues if it was running. */
  seek: (clock: number) => void;
}

/**
 * Drives the Trajectory's replay clock off `requestAnimationFrame`.
 *
 * The frame loop reads its inputs from refs rather than closing over state, so
 * changing speed mid-playback never restarts the loop — restarting it would
 * reset the frame timestamp and jump the marker by however long the last frame
 * happened to be.
 *
 * The loop is torn down on unmount and whenever playback stops, so an
 * unmounted Trajectory leaves no orphaned frame request behind.
 */
export function usePlayback(start: number, end: number): PlaybackState {
  const [clock, setClock] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  const clockRef = useRef(start);
  const speedRef = useRef<PlaybackSpeed>(speed);
  speedRef.current = speed;

  // A new path is a new flight: rewind rather than leaving the clock parked at
  // an instant the current interval may not even contain.
  useEffect(() => {
    clockRef.current = start;
    setClock(start);
    setPlaying(false);
  }, [start, end]);

  useEffect(() => {
    if (!playing) return;

    let frame = 0;
    // Seeded on the first frame rather than now, so the wait between the
    // effect running and the first callback is not charged to the aircraft.
    let previous: number | null = null;

    const tick = (now: number) => {
      const elapsedMs = previous == null ? 0 : now - previous;
      previous = now;

      const next = advanceClock({
        clock: clockRef.current,
        elapsedMs,
        speed: speedRef.current,
        end,
      });
      clockRef.current = next.clock;
      setClock(next.clock);

      if (next.finished) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, end]);

  const toggle = useCallback(() => {
    setPlaying((wasPlaying) => {
      if (wasPlaying) return false;
      // Pressing play at the end means "again", not "stay finished".
      if (clockRef.current >= end) {
        clockRef.current = start;
        setClock(start);
      }
      return true;
    });
  }, [start, end]);

  /**
   * Seeking writes the ref as well as the state, because the frame loop reads
   * only the ref. Updating state alone would let the very next frame advance
   * from the pre-seek position and snap the marker back.
   */
  const seek = useCallback(
    (next: number) => {
      const clamped = Math.min(end, Math.max(start, next));
      clockRef.current = clamped;
      setClock(clamped);
    },
    [start, end],
  );

  return { clock, playing, speed, toggle, setSpeed, seek };
}
