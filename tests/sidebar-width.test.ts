import { test } from "node:test";
import assert from "node:assert/strict";
import { clampSidebarWidth, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../src/components/layout/use-sidebar-width";

test("sidebar width stays between the default, half the window and the hard cap", () => {
  assert.equal(clampSidebarWidth(100, 1600), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(450.4, 1600), 450);
  assert.equal(clampSidebarWidth(1200, 1600), SIDEBAR_MAX_WIDTH);
  assert.equal(SIDEBAR_MAX_WIDTH, 480);
  assert.equal(clampSidebarWidth(470, 900), 450);
  assert.equal(clampSidebarWidth(400, 500), SIDEBAR_MIN_WIDTH);
});
