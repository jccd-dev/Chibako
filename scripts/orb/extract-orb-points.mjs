// One-off: turns the Illustrator dot-sphere SVG into public/orb-points.bin.
// Format per bead (6 bytes): x, y as uint16 (0..65535 over the 100-unit viewBox), radius uint8 (*100), core brightness uint8.
import { readFileSync, writeFileSync } from "node:fs";

const [src, out = "public/orb-points.bin"] = process.argv.slice(2);
if (!src) throw new Error("usage: node scripts/orb/extract-orb-points.mjs <orb.svg> [out.bin]");
const svg = readFileSync(src, "utf8");
const seen = new Set();
const beads = [...svg.matchAll(/<radialGradient[^>]*cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"[\s\S]*?fill:#([0-9A-F]{6})/g)].filter(([, cx, cy]) => !seen.has(cx + "," + cy) && seen.add(cx + "," + cy));
const buf = Buffer.alloc(beads.length * 6);
beads.forEach(([, cx, cy, r, fill], i) => {
  const o = i * 6;
  buf.writeUInt16LE(Math.round(((+cx - 200) / 100) * 65535), o);
  buf.writeUInt16LE(Math.round(((+cy - 200) / 100) * 65535), o + 2);
  buf.writeUInt8(Math.min(255, Math.round(+r * 100)), o + 4);
  buf.writeUInt8(parseInt(fill.slice(0, 2), 16), o + 5);
});
writeFileSync(out, buf);
console.log(`${beads.length} beads -> ${out} (${buf.length} bytes)`);
