import assert from "node:assert/strict";
import { test } from "node:test";
import { clampOverlayPoint, edgeScrollDelta, reorderBySlot } from "../src/components/dnd/drag-math";
import { rescheduleRange } from "../src/features/calendar/note-dates";

test("edgeScrollDelta accelerates smoothly near container edges and stays zero inside", () => {
  assert.equal(edgeScrollDelta(200, 0, 400), 0);
  assert.equal(edgeScrollDelta(-10, 0, 400), 0);
  assert.equal(edgeScrollDelta(410, 0, 400), 0);
  assert.equal(edgeScrollDelta(50, 0, 80), 0, "tiny containers smaller than 2*edgePx do not oscillate");

  const nearTop = edgeScrollDelta(8, 0, 400, 48, 12);
  const midTop = edgeScrollDelta(32, 0, 400, 48, 12);
  assert.ok(nearTop < midTop && midTop < 0);

  const nearBottom = edgeScrollDelta(392, 0, 400, 48, 12);
  const midBottom = edgeScrollDelta(368, 0, 400, 48, 12);
  assert.ok(nearBottom > midBottom && midBottom > 0);
});

test("reorderBySlot moves items cleanly and rejects no-op or out-of-bounds slots", () => {
  assert.equal(reorderBySlot(["a", "b", "c"], 1, 1), null);
  assert.equal(reorderBySlot(["a", "b", "c"], 1, 2), null);
  assert.equal(reorderBySlot(["a", "b", "c"], -1, 0), null);
  assert.equal(reorderBySlot(["a", "b", "c"], 0, 5), null);

  assert.deepEqual(reorderBySlot(["a", "b", "c"], 0, 3), ["b", "c", "a"]);
  assert.deepEqual(reorderBySlot(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(reorderBySlot(["a", "b", "c", "d"], 1, 3), ["a", "c", "b", "d"]);
});

test("clampOverlayPoint keeps floating drag previews inside the viewport", () => {
  assert.deepEqual(clampOverlayPoint(-20, -10, 200, 40, 1000, 800, 8), { x: 8, y: 8 });
  assert.deepEqual(clampOverlayPoint(950, 790, 200, 40, 1000, 800, 8), { x: 792, y: 752 });
  assert.deepEqual(clampOverlayPoint(300, 250, 200, 40, 1000, 800, 8), { x: 300, y: 250 });
});

test("moving a multi-day range anchored to its start date lands with cursor cell as start", () => {
  const fourDays = { date: "2026-11-30", endDate: "2026-12-03" };
  assert.deepEqual(
    rescheduleRange(fourDays, "move", fourDays.date, "2026-12-01"),
    { date: "2026-12-01", end_date: "2026-12-04" },
  );
});
