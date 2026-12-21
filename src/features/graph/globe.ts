import { GOLDEN_ANGLE, type GalaxyLayout } from "@/lib/graph-layout";

interface Point { x: number; y: number; z: number }

// Fibonacci spacing gives each hub a patch of sky without crowding the poles.
function sphere(i: number, count: number): Point {
  const y = 1 - (2 * i + 1) / count;
  const r = Math.sqrt(1 - y * y);
  return { x: r * Math.sin(i * GOLDEN_ANGLE), y, z: r * Math.cos(i * GOLDEN_ANGLE) };
}

export function globePoints({ placements, degree }: GalaxyLayout) {
  const groups = new Map<string, string[]>();
  const isolated: string[] = [];
  for (const [id, slot] of placements) {
    if (!degree.get(id)) {
      isolated.push(id);
      continue;
    }
    const key = `${slot.galaxy}/${slot.cluster}`;
    const members = groups.get(key) ?? [];
    members.push(id);
    groups.set(key, members);
  }

  const points = new Map<string, Point>();
  let i = 0;
  for (const [hub, ...members] of groups.values()) {
    const center = sphere(i++, groups.size);
    const distance = groups.size === 1 ? 0 : 0.76;
    const spread = Math.min(1 - distance, 1.3 / Math.sqrt(groups.size));
    points.set(hub, { x: center.x * distance, y: center.y * distance, z: center.z * distance });
    members.forEach((id, j) => {
      const p = sphere(j, members.length);
      points.set(id, {
        x: center.x * distance + spread * p.x,
        y: center.y * distance + spread * p.y,
        z: center.z * distance + spread * p.z,
      });
    });
  }
  // Offset the outer shell so equal-sized groups never hide each other at every angle.
  isolated.forEach((id, j) => {
    const p = sphere(j, isolated.length);
    points.set(id, { x: p.z, y: p.y, z: -p.x });
  });
  return points;
}

export function project({ x, y, z }: Point, yaw: number, pitch: number) {
  const side = x * Math.cos(yaw) + z * Math.sin(yaw);
  const back = z * Math.cos(yaw) - x * Math.sin(yaw);
  const depth = back * Math.cos(pitch) - y * Math.sin(pitch);
  const scale = 0.95 / (1 - depth * 0.3);
  return { x: side * scale, y: (y * Math.cos(pitch) + back * Math.sin(pitch)) * scale, depth, scale };
}
