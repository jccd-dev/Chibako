/** Shape math for VaultOrb: each state places every bead of the dot-sphere somewhere in unit space. */

export type VaultOrbState = "idle" | "speaking" | "loading" | "searching" | "working";
export const VAULT_ORB_STATES: readonly VaultOrbState[] = ["idle", "speaking", "loading", "searching", "working"];

/** Beads from public/orb-points.bin (built by scripts/orb/extract-orb-points.mjs), unprojected onto a hemisphere. */
export type Beads = {
  count: number;
  x: Float32Array; // unit-disc coords, 1 = sphere rim
  y: Float32Array;
  z: Float32Array; // 0 at the rim and for the loose beads outside it
  d: Float32Array; // distance from centre
  size: Float32Array; // bead radius in the same units
  alpha: Float32Array;
  seed: Float32Array;
  extent: number; // farthest bead
};

export type OrbFrame = { time: number; cosSpin: number; sinSpin: number; energy: number };
export type BeadPoint = { x: number; y: number; z: number; glow: number };


/** Canvas fit radius: every shape stays inside it, so the canvas never clips the orb. */
export const ORB_FIT = 1.1;

export function parseBeads(buffer: ArrayBuffer, random: () => number = Math.random): Beads {
  const view = new DataView(buffer);
  const count = Math.floor(buffer.byteLength / 6);
  const rawX = new Float32Array(count);
  const rawY = new Float32Array(count);
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < count; i++) {
    rawX[i] = view.getUint16(i * 6, true) / 655.35;
    rawY[i] = view.getUint16(i * 6 + 2, true) / 655.35;
    cx += rawX[i];
    cy += rawY[i];
  }
  cx /= count;
  cy /= count;
  const dist = Array.from(rawX, (x, i) => Math.hypot(x - cx, rawY[i] - cy)).sort((a, b) => a - b);
  const rim = dist[Math.floor(count * 0.97)]; // loose beads past the rim stay flat

  const beads: Beads = {
    count,
    x: new Float32Array(count),
    y: new Float32Array(count),
    z: new Float32Array(count),
    d: new Float32Array(count),
    size: new Float32Array(count),
    alpha: new Float32Array(count),
    seed: new Float32Array(count),
    extent: dist[count - 1] / rim,
  };
  for (let i = 0; i < count; i++) {
    const x = (rawX[i] - cx) / rim;
    const y = (rawY[i] - cy) / rim;
    const d = Math.hypot(x, y);
    const core = view.getUint8(i * 6 + 5);
    beads.x[i] = x;
    beads.y[i] = y;
    beads.d[i] = d;
    beads.z[i] = Math.sqrt(Math.max(0, 1 - d * d));
    beads.size[i] = view.getUint8(i * 6 + 4) / 100 / rim;
    beads.alpha[i] = Math.min(1, 0.32 + core / 120);
    beads.seed[i] = random();
  }
  return beads;
}

/** Writes bead `i`'s position for `state` into `out`. Positions stay within `ORB_FIT`. */
export function shapeBead(state: VaultOrbState, beads: Beads, i: number, frame: OrbFrame, out: BeadPoint) {
  const { time: t, cosSpin, sinSpin, energy } = frame;
  const d = beads.d[i];
  // The sphere shapes share the slow spin around the view axis.
  const sx = beads.x[i] * cosSpin - beads.y[i] * sinSpin;
  const sy = beads.x[i] * sinSpin + beads.y[i] * cosSpin;
  const sz = beads.z[i];

  switch (state) {
    case "idle": {
      // Resting sphere with a slow breathing ripple from the centre; crests glow softly, never white.
      const wave = Math.sin(d * 9 - t * 2.1);
      const k = 0.97 + energy * 0.022 * wave;
      out.x = sx * k; out.y = sy * k; out.z = sz * k;
      out.glow = 0.55 + 0.75 * energy * Math.max(0, wave);
      return;
    }
    case "speaking": {
      // Two tilted silk ribbons wave across the sphere in opposite directions with a voice envelope;
      // they glow brightest where they cross.
      const voice = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 4.8) * Math.sin(t * 1.9 + 0.7));
      const d1 = sy - 0.15 + 0.42 * sx - 0.22 * Math.sin(sx * 3.2 - t * 2.6) * voice;
      const d2 = sy + 0.15 - 0.42 * sx + 0.2 * Math.sin(sx * 2.6 + t * 2 + 1.2) * voice;
      const w1 = Math.exp(-((d1 / 0.15) ** 2));
      const w2 = Math.exp(-((d2 / 0.16) ** 2));
      const w = Math.min(1, w1 + 0.85 * w2);
      const k = 0.88 + 0.08 * w * voice;
      out.x = sx * k;
      // Pinch beads onto each ribbon's centreline, easing off toward the rim so the silhouette stays round.
      out.y = sy * k - 0.34 * (d1 * w1 + d2 * w2) * Math.max(0, 1 - d * d);
      out.z = sz * k;
      out.glow = 0.18 + (1.42 * w + 0.58 * w1 * w2) * (0.65 + 0.35 * voice);
      return;
    }
    case "loading": {
      // One broad wave sweeps across the visible face, left rim to right rim, then starts again.
      // The crest runs a little past each rim so the loop has a short breath between sweeps.
      const lon = Math.atan2(beads.x[i], sz); // unspun, so the sweep stays horizontal
      const crestAt = -1.9 + 3.8 * ((t * 0.4) % 1);
      const offset = lon - crestAt;
      const w = Math.exp(-((offset / 0.55) ** 2));
      const k = 0.89 + 0.07 * w;
      out.x = sx * k - 0.06 * offset * w; out.y = sy * k; out.z = sz * k;
      out.glow = 0.22 + 1.88 * w;
      return;
    }
    case "searching": {
      // A smaller sphere with a white-hot scan band sweeping top to bottom; beads under the band lift out.
      const band = Math.sin(t * 1.5) * 0.7;
      const hit = Math.exp(-(((sy * 0.8 - band) / 0.09) ** 2));
      const k = 0.8 * (1 + 0.08 * hit);
      out.x = sx * k; out.y = sy * k; out.z = sz * k;
      out.glow = 0.5 + 2.4 * hit;
      return;
    }
    case "working": {
      // Two diagonal swells drift against each other like folding silk; beads bunch along each fold
      // and bloom white where the folds cross.
      const a = 0.7 * (sx + sy), b = 0.7 * (sx - sy);
      const ph1 = a * 5.2 - t * 2 + sz * 0.7;
      const ph2 = b * 4.6 + t * 1.7 - sz * 0.6;
      const w1 = (0.5 + 0.5 * Math.sin(ph1)) ** 4;
      const w2 = (0.5 + 0.5 * Math.sin(ph2)) ** 4;
      const w = Math.min(1, 0.85 * (w1 + w2));
      const k = 0.86 + 0.09 * w;
      // Slide beads along each wave's slope so they gather on the ridges.
      const p1 = 0.028 * Math.cos(ph1) * (0.35 + 0.65 * w1);
      const p2 = 0.028 * Math.cos(ph2) * (0.35 + 0.65 * w2);
      out.x = sx * k + (p1 + p2) * 0.7; out.y = sy * k + (p1 - p2) * 0.7; out.z = sz * k;
      out.glow = 0.16 + 1.38 * w + 0.64 * w1 * w2;
      return;
    }
  }
}
