import { test } from "node:test";
import assert from "node:assert/strict";
import { clampSidebarWidth, SIDEBAR_MIN_WIDTH } from "../src/components/layout/use-sidebar-width";

test("sidebar width stays between the default and half the window", () => {
  assert.equal(clampSidebarWidth(100, 1600), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(500.4, 1600), 500);
  assert.equal(clampSidebarWidth(1200, 1600), 800);
  assert.equal(clampSidebarWidth(400, 500), SIDEBAR_MIN_WIDTH);
});
