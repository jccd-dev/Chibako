import assert from "node:assert/strict";
import { test } from "node:test";
import type { PropValue } from "../src/lib/markdown";
import { convertPropertyValue, replaceProperty } from "../src/features/notes/property-value";

test("changing a property type converts the value and flags lost text", () => {
  assert.deepEqual(convertPropertyValue("a, b", "tags"), { value: ["a", "b"], lossy: false });
  assert.deepEqual(convertPropertyValue(["a", "b"], "string"), { value: "a, b", lossy: false });
  assert.deepEqual(convertPropertyValue(12, "select"), { value: "12", lossy: false });
  assert.deepEqual(convertPropertyValue("12", "number"), { value: 12, lossy: false });
  assert.deepEqual(convertPropertyValue("0917", "number"), { value: 917, lossy: true });
  assert.deepEqual(convertPropertyValue("soon", "number"), { value: "", lossy: true });
  assert.deepEqual(convertPropertyValue("2026-12-20", "date"), { value: "2026-12-20", lossy: false });
  assert.deepEqual(convertPropertyValue("soon", "date"), { value: "", lossy: true });
  assert.deepEqual(convertPropertyValue("True", "checkbox"), { value: true, lossy: false });
  assert.deepEqual(convertPropertyValue("soon", "checkbox"), { value: false, lossy: true });
  for (const [value, type] of [[["a, b"], "tags"], [3, "number"], [true, "checkbox"], ["", "number"]] as const) {
    assert.deepEqual(convertPropertyValue(value as PropValue, type).value, value);
  }
  assert.deepEqual(convertPropertyValue("", "checkbox"), { value: false, lossy: false });
});

test("renaming a property keeps its position", () => {
  const props = replaceProperty({ a: "1", b: "2", c: "3" }, "b", "z", "2");
  assert.deepEqual(Object.entries(props), [["a", "1"], ["z", "2"], ["c", "3"]]);
});
