"use client";

import type { MotionValue } from "motion/react";
import { useEffect, useRef } from "react";

import { buildAircraft, EMITTERS } from "./aircraft";
import {
  applyMat3,
  clearFramebuffer,
  createFramebuffer,
  glyphFor,
  renderMesh,
  rotationMatrix,
  splat,
  type Framebuffer,
  type Vec3,
} from "./engine";

/** Cell size adapts to the viewport: finer glyphs on narrow screens give the
 *  aircraft enough cells to resolve; desktop keeps a calmer grain. */
const fontSizeFor = (w: number) => (w < 480 ? 6 : w < 900 ? 8 : 9);
/** Cells brighter than this render in the accent colour (amber). */
const HOT = 0.99;
const CAM_DIST = 18;
const BASE_COLOR = "rgba(212, 212, 216, 0.92)";
const HOT_COLOR = "rgba(251, 191, 36, 0.95)";
/** Fraction of the chat's scroll the star field pans at. Well below 1 so the
 *  stars read as far away — the view moves, the sky barely does. */
const STAR_PARALLAX = 0.15;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Wrap an angle to [-π, π]. */
const wrapAngle = (a: number) => {
  const t = (a + Math.PI) % (Math.PI * 2);
  return (t < 0 ? t + Math.PI * 2 : t) - Math.PI;
};

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number; life: number;
}

/**
 * The scene reads scroll progress straight from the MotionValue inside its
 * rAF loop — scrolling never re-renders React, it only re-poses the aircraft.
 * `fade` is an extra global dimmer, animated down once the chat takes over.
 * `parallax` carries the chat scroller's scrollTop (px); the star field pans
 * against it so the sky feels fixed in place behind the moving messages.
 */
export function AsciiPlane({
  progress,
  fade,
  parallax,
  className,
}: {
  progress: MotionValue<number>;
  fade?: MotionValue<number>;
  parallax?: MotionValue<number>;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const mesh = buildAircraft();
    const light: Vec3 = { x: -0.45, y: 0.72, z: -0.53 };
    const emitterPool = [...EMITTERS.engines, ...EMITTERS.wingtips];

    let fb: Framebuffer | null = null;
    let cssW = 0;
    let cssH = 0;
    let cellW = 5;
    let cellH = 8;

    // Star field in normalised coords so it survives resizes. `cull` staggers
    // which stars die first as the climb thins the sky out.
    const stars = Array.from({ length: 420 }, () => ({
      x: Math.random(),
      y: Math.random(),
      base: 0.04 + Math.random() * 0.13,
      speed: 0.4 + Math.random() * 1.6,
      phase: Math.random() * Math.PI * 2,
      cull: Math.random(),
    }));

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      cssW = rect.width;
      cssH = rect.height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const fontSize = fontSizeFor(cssW);
      ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = "top";
      cellH = fontSize;
      cellW = ctx.measureText("M").width || fontSize * 0.6;
      fb = createFramebuffer(
        Math.max(2, Math.floor(cssW / cellW)),
        Math.max(2, Math.floor(cssH / cellH)),
        cellW,
        cellH,
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    // Drag-to-rotate with inertia; its weight fades out once takeoff begins.
    let dragYaw = 0;
    let dragPitch = 0;
    let yawVel = 0;
    let pitchVel = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      yawVel = 0;
      pitchVel = 0;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      yawVel = dx * 0.006;
      pitchVel = dy * 0.004;
      dragYaw += yawVel;
      dragPitch = Math.min(0.4, Math.max(-0.4, dragPitch + pitchVel));
    };
    const onPointerUp = () => {
      dragging = false;
      canvas.style.cursor = "grab";
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.style.cursor = "grab";
    canvas.style.touchAction = "pan-y"; // vertical scroll still drives launch

    const particles: Particle[] = [];
    let emitCarry = 0;
    const emitted: Vec3 = { x: 0, y: 0, z: 0 };
    const backward: Vec3 = { x: 0, y: 0, z: 0 };

    let raf = 0;
    let last = performance.now();
    let time = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const buf = fb;
      if (document.hidden || !buf || cssW < 10) return;
      time += dt;

      const p = Math.min(1, Math.max(0, progress.get()));
      const launch = smoothstep(0.12, 0.62, p);
      const cruise = smoothstep(0.62, 1, p);
      const dragWeight = 1 - smoothstep(0.08, 0.3, p);

      // Inertia when the pointer lets go; pitch eases back so the framing
      // always recomposes, yaw stays wherever the visitor spun it.
      if (!dragging) {
        dragYaw += yawVel;
        dragPitch = Math.min(0.4, Math.max(-0.4, dragPitch + pitchVel));
        yawVel *= 0.94;
        pitchVel *= 0.94;
        dragPitch *= 0.97;
      }

      const sway = reduceMotion ? 0 : 1;
      const idleYaw = Math.sin(time * 0.32) * 0.16 * sway;
      const idlePitch = -0.22 + Math.sin(time * 0.47) * 0.03 * sway;
      const idleRoll = Math.sin(time * 0.26) * 0.05 * sway;

      // dragYaw accumulates full spins; wrapping at the blend keeps the
      // takeoff from unwinding every stored revolution — it only settles
      // the short-path residue (at most half a turn).
      const yaw = wrapAngle(idleYaw + dragYaw) * dragWeight + Math.PI * launch;
      const pitch =
        idlePitch * (1 - launch) + dragPitch * dragWeight + 0.5 * launch;
      const roll = idleRoll * (1 - launch) + Math.sin(launch * Math.PI) * 0.28;
      const rot = rotationMatrix(yaw, pitch, roll);

      const scale = lerp(lerp(1, 0.82, launch), 0.4, cruise);
      const climb = cruise * 1.15;
      // The dimmer only touches the aircraft: behind the chat the plane
      // fades out entirely while the stars keep the sky alive. Below ~1%
      // its pass is skipped outright — a z-buffered but invisible mesh
      // would punch a plane-shaped hole in the star field.
      const dim = fade ? fade.get() : 1;
      const planeVisible = dim > 0.01;
      const gain = lerp(1, 0.4, cruise) * dim;
      const centerX = buf.w / 2;
      const centerY = buf.h * lerp(lerp(0.55, 0.5, launch), 0.37, cruise);
      // Narrow screens get a longer focal so the aircraft fills the width.
      const focalPx = Math.min(cssW * (cssW < 640 ? 1.9 : 1.7), cssH * 2.6);

      clearFramebuffer(buf);
      if (planeVisible) {
        renderMesh(buf, mesh, {
          rotation: rot,
          translate: { x: 0, y: climb, z: 0 },
          scale,
          camDist: CAM_DIST,
          focalPx,
          centerX,
          centerY,
          light,
          ambient: 0.13,
          diffuse: 0.66,
          rim: 0.34,
          gain,
        });
      }

      // Wingtip strobes: brief hot flashes while the aircraft is on display.
      if (planeVisible && !reduceMotion && launch < 0.6 && (time * 0.9) % 1 < 0.07) {
        for (const tip of EMITTERS.wingtips) {
          applyMat3(rot, tip.x * scale, tip.y * scale, tip.z * scale, emitted);
          const z = emitted.z + CAM_DIST;
          splat(
            buf,
            centerX + (emitted.x / z) * focalPx / cellW,
            centerY - ((emitted.y + climb) / z) * focalPx / cellH,
            z - 0.2,
            1.15,
            0.6,
          );
        }
      }

      // Contrail: particles stream backwards (world +Z of the model) once
      // the launch sequence is underway.
      const rate = smoothstep(0.16, 0.5, p) * 55 * (1 - 0.85 * cruise);
      if (planeVisible && rate > 0 && !reduceMotion) {
        emitCarry += rate * dt;
        applyMat3(rot, 0, 0, 1, backward);
        while (emitCarry >= 1 && particles.length < 420) {
          emitCarry -= 1;
          const src = emitterPool[(Math.random() * emitterPool.length) | 0];
          if (!src) break;
          applyMat3(rot, src.x * scale, src.y * scale, src.z * scale, emitted);
          const speed = 3.5 + 5 * p;
          particles.push({
            x: emitted.x,
            y: emitted.y + climb,
            z: emitted.z,
            vx: backward.x * speed + (Math.random() - 0.5) * 0.35,
            vy: backward.y * speed + (Math.random() - 0.5) * 0.35,
            vz: backward.z * speed + (Math.random() - 0.5) * 0.35,
            age: 0,
            life: 1 + Math.random() * 0.8,
          });
        }
      }
      if (!planeVisible) particles.length = 0;
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        if (!pt) continue;
        pt.age += dt;
        if (pt.age >= pt.life) {
          particles.splice(i, 1);
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.z += pt.vz * dt;
        const z = pt.z + CAM_DIST;
        if (z <= 0.2) continue;
        const a = pt.age / pt.life;
        splat(
          buf,
          centerX + (pt.x / z) * focalPx / cellW,
          centerY - (pt.y / z) * focalPx / cellH,
          z,
          0.26 * (1 - a) * gain,
          0.3 + a * 1.3,
        );
      }

      // Stars fill only cells the aircraft left empty. They die off one by
      // one through the climb until only a faint ~15% remain behind the chat.
      // Chat scroll pans the field (wrapped, brighter stars drift slightly
      // more — nearer), so scrolling reads as moving the view over a fixed sky.
      const starFade = 1 - 0.85 * smoothstep(0.18, 0.92, p);
      const starDim = lerp(1, 0.75, cruise);
      const drift = parallax ? (parallax.get() * STAR_PARALLAX) / cellH : 0;
      for (const s of stars) {
        if (s.cull > starFade) continue;
        const sx = s.x * buf.w;
        let sy = (s.y * buf.h - drift * (0.6 + s.base * 3)) % buf.h;
        if (sy < 0) sy += buf.h;
        const idx = (sy | 0) * buf.w + (sx | 0);
        if ((buf.depth[idx] ?? Infinity) !== Infinity) continue;
        const tw = reduceMotion
          ? 1
          : 0.65 + 0.35 * Math.sin(time * s.speed + s.phase);
        splat(buf, sx, sy, 1e6, s.base * tw * starDim, 0);
      }

      // Draw: one string per row for the base colour, a sparse second pass
      // for hot cells. Two fillText calls per row keeps this trivially fast.
      ctx.clearRect(0, 0, cssW, cssH);
      const baseRow: string[] = new Array<string>(buf.w);
      const hotRow: string[] = new Array<string>(buf.w);
      for (let y = 0; y < buf.h; y++) {
        let hasHot = false;
        for (let x = 0; x < buf.w; x++) {
          const l = buf.lum[y * buf.w + x] ?? 0;
          const g = glyphFor(l);
          if (l >= HOT) {
            baseRow[x] = " ";
            hotRow[x] = g;
            hasHot = true;
          } else {
            baseRow[x] = g;
            hotRow[x] = " ";
          }
        }
        ctx.fillStyle = BASE_COLOR;
        ctx.fillText(baseRow.join(""), 0, y * cellH);
        if (hasHot) {
          ctx.fillStyle = HOT_COLOR;
          ctx.fillText(hotRow.join(""), 0, y * cellH);
        }
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
    };
  }, [progress, fade, parallax]);

  return <canvas ref={canvasRef} aria-hidden className={className} />;
}
