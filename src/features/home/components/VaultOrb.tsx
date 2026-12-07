"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { cn } from "@/lib/utils";
import { ORB_FIT, parseBeads, shapeBead, VAULT_ORB_STATES, type BeadPoint, type Beads, type VaultOrbState } from "@/features/home/vault-orb-shapes";

let beadsPromise: Promise<Beads> | null = null;

function loadBeads() {
  beadsPromise ??= fetch("/orb-points.bin")
    .then((response) => {
      if (!response.ok) throw new Error(`orb-points.bin: ${response.status}`);
      return response.arrayBuffer();
    })
    .then((buffer) => parseBeads(buffer))
    .catch((error) => {
      beadsPromise = null;
      throw error;
    });
  return beadsPromise;
}

function sprite(stops: [number, string][]) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  return canvas;
}

/** The colour at zero opacity. Fading to "transparent" (transparent black) leaves a dark fringe on the page. */
function clearOf(color: string) {
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return `rgb(${r} ${g} ${b} / 0)`;
}

/** A crisp dot in the theme's brand colour, anti-aliased only at its edge. No glow. */
const beadSprite = (color: string, clear: string) => sprite([[0, color], [0.8, color], [1, clear]]);

const weightsFor = (state: VaultOrbState) =>
  Object.fromEntries(VAULT_ORB_STATES.map((s) => [s, s === state ? 1 : 0])) as Record<VaultOrbState, number>;

/** Chibako's dot-sphere. Blooms in on load, then morphs between shapes as `state` changes. */
export function VaultOrb({ state = "idle", className }: { state?: VaultOrbState; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const morphRef = useRef<(next: VaultOrbState) => void>(() => {});

  useEffect(() => {
    stateRef.current = state;
    morphRef.current(state);
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let beads: Beads | null = null;
    let color = "rgb(136 136 136)";
    let clear = "rgb(136 136 136 / 0)";
    let dot = beadSprite(color, clear);
    const motion = { intro: 0, spin: 0, energy: 0.6, tiltX: 0, tiltY: 0, time: 0 };
    const weights = weightsFor(stateRef.current);
    const point: BeadPoint = { x: 0, y: 0, z: 0, glow: 1 };
    let visible = true;
    let disposed = false;

    const paintSprites = () => {
      color = getComputedStyle(canvas).color;
      clear = clearOf(color);
      dot = beadSprite(color, clear);
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
    };

    const render = () => {
      if (!beads || !visible) return;
      const { width, height } = canvas;
      const scale = ((Math.min(width, height) / 2) * 0.96) / ORB_FIT;
      const { intro, spin, energy, time } = motion;
      const frame = { time, energy, cosSpin: Math.cos(spin), sinSpin: Math.sin(spin) };
      const active = VAULT_ORB_STATES.filter((s) => weights[s] > 0.002);
      const total = active.reduce((sum, s) => sum + weights[s], 0);
      // Searching looks around on its own, on top of the pointer lean.
      const tiltX = motion.tiltX + weights.searching * 0.35 * Math.sin(time * 0.9);
      const tiltY = motion.tiltY + weights.searching * 0.5 * Math.sin(time * 0.6);
      const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
      const cosY = Math.cos(tiltY), sinY = Math.sin(tiltY);
      const { d, size, alpha, seed } = beads;

      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < beads.count; i++) {
        // Bloom from the core: each bead starts pulled inward, so the intro never spills past the sphere.
        const p = Math.min(1, Math.max(0, (intro - d[i] * 0.35) / 0.65));
        if (p === 0) continue;
        const settle = 1 - (1 - p) ** 3;

        let x = 0, y = 0, z = 0, glow = 0;
        for (const s of active) {
          shapeBead(s, beads, i, frame, point);
          const w = weights[s] / total;
          x += point.x * w; y += point.y * w; z += point.z * w; glow += point.glow * w;
        }

        if (settle < 1) {
          const pull = 1 - (1 - settle) * (0.45 + 0.5 * seed[i]);
          const swirl = (1 - settle) * (seed[i] - 0.5) * 1.6;
          const c = Math.cos(swirl), s = Math.sin(swirl);
          [x, y, z] = [(x * c - y * s) * pull, (x * s + y * c) * pull, z * pull];
        }

        // Tilt toward the pointer, then project straight on; beads facing away fade.
        const ry = y * cosX - z * sinX;
        const rz1 = y * sinX + z * cosX;
        const rx = x * cosY + rz1 * sinY;
        const rz = rz1 * cosY - x * sinY;
        const depth = Math.min(1, Math.max(0.03, rz * rz * 1.3)); // the rim is dense in projection, so it fades

        // Wave crests are solid dots, troughs fade back; dots stay separate so it reads as particles, not light.
        ctx.globalAlpha = Math.min(1, settle * depth * (0.6 + 0.4 * alpha[i]) * (0.18 + 0.45 * glow));
        const r = size[i] * scale * 0.8;
        ctx.drawImage(dot, width / 2 + rx * scale - r, height / 2 + ry * scale - r, r * 2, r * 2);
      }

      ctx.globalAlpha = 1;
    };

    resize();
    paintSprites();
    const resizeObserver = new ResizeObserver(() => { resize(); render(); });
    resizeObserver.observe(canvas);
    const intersectionObserver = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    intersectionObserver.observe(canvas);
    // next-themes swaps the root class; repaint the dot in the new brand colour.
    const themeObserver = new MutationObserver(() => { paintSprites(); render(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });

    const mm = gsap.matchMedia();
    loadBeads().then((loaded) => {
      if (disposed) return;
      beads = loaded;
      mm.add({ reduce: "(prefers-reduced-motion: reduce)", full: "(prefers-reduced-motion: no-preference)" }, (context) => {
        if (context.conditions?.reduce) {
          // Still shapes: the state still reads, nothing moves.
          gsap.set(motion, { intro: 1, spin: 0, energy: 0, tiltX: 0, tiltY: 0, time: 0 });
          morphRef.current = (next) => { Object.assign(weights, weightsFor(next)); render(); };
          morphRef.current(stateRef.current);
          return;
        }
        morphRef.current = (next) => {
          gsap.to(weights, { ...weightsFor(next), duration: 0.9, ease: "power2.inOut", overwrite: true });
        };
        gsap.fromTo(motion, { intro: 0 }, { intro: 1, duration: 2.2, ease: "power2.out" });
        gsap.to(motion, { spin: `+=${Math.PI * 2}`, duration: 140, ease: "none", repeat: -1 });
        gsap.to(motion, { energy: 1, duration: 3.2, ease: "sine.inOut", repeat: -1, yoyo: true });
        const toTiltX = gsap.quickTo(motion, "tiltX", { duration: 1.1, ease: "power3.out" });
        const toTiltY = gsap.quickTo(motion, "tiltY", { duration: 1.1, ease: "power3.out" });
        const lean = (event: PointerEvent) => {
          const box = canvas.getBoundingClientRect();
          toTiltY(((event.clientX - box.left) / box.width - 0.5) * 0.6);
          toTiltX(-((event.clientY - box.top) / box.height - 0.5) * 0.6);
        };
        const rest = () => { toTiltX(0); toTiltY(0); };
        const tick = (time: number) => { motion.time = time; render(); };
        canvas.addEventListener("pointermove", lean);
        canvas.addEventListener("pointerleave", rest);
        gsap.ticker.add(tick);
        return () => {
          canvas.removeEventListener("pointermove", lean);
          canvas.removeEventListener("pointerleave", rest);
          gsap.ticker.remove(tick);
          gsap.killTweensOf(weights);
        };
      });
    }).catch((error) => console.error("Orb failed to load", error));

    return () => {
      disposed = true;
      morphRef.current = () => {};
      mm.revert();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      themeObserver.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className={cn("text-brand", className)} />;
}
