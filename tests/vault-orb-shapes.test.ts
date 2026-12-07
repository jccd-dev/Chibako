import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ORB_FIT, parseBeads, shapeBead, VAULT_ORB_STATES, type BeadPoint } from "../src/features/home/vault-orb-shapes";

const file = readFileSync("public/orb-points.bin");
const beads = parseBeads(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), () => 0.5);

test("every orb state keeps beads inside the canvas fit radius", () => {
  const out: BeadPoint = { x: 0, y: 0, z: 0, glow: 0 };
  for (const state of VAULT_ORB_STATES) {
    for (const time of [0, 0.4, 1.3, 2.7, 5.9]) {
      const spin = time * 0.3;
      const frame = { time, energy: 1, cosSpin: Math.cos(spin), sinSpin: Math.sin(spin) };
      let max = 0;
      for (let i = 0; i < beads.count; i++) {
        shapeBead(state, beads, i, frame, out);
        assert.ok(Number.isFinite(out.x + out.y + out.z + out.glow), `${state} bead ${i} is not finite`);
        max = Math.max(max, Math.hypot(out.x, out.y, out.z));
      }
      // Rotation (pointer tilt) preserves length, so this bounds the projected radius too.
      assert.ok(max <= ORB_FIT, `${state} at t=${time} reaches ${max.toFixed(3)} > ${ORB_FIT}`);
    }
  }
});

