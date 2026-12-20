import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CARD_FIELDS, parseCardFields, type CardField } from "../src/features/tasks/components/card-properties-storage";
import { CardProperties, useCardProperties } from "../src/features/tasks/components/CardProperties";

describe("card properties", () => {
  it("defaults to status, date, and priority when unset or corrupted", () => {
    assert.deepEqual(DEFAULT_CARD_FIELDS, ["status", "date", "priority"]);
    assert.deepEqual(parseCardFields(null), ["status", "date", "priority"]);
    assert.deepEqual(parseCardFields(""), ["status", "date", "priority"]);
    assert.deepEqual(parseCardFields("{not-json"), ["status", "date", "priority"]);
    assert.deepEqual(parseCardFields("null"), ["status", "date", "priority"]);
    assert.deepEqual(parseCardFields(JSON.stringify({ fields: ["status"] })), ["status", "date", "priority"]);
    assert.deepEqual(parseCardFields(JSON.stringify(["bogus", 42, null])), ["status", "date", "priority"]);
  });

  it("allows an explicit empty array (no card properties shown)", () => {
    assert.deepEqual(parseCardFields("[]"), []);
  });

  it("validates, deduplicates, and canonicalizes parsed card fields", () => {
    assert.deepEqual(
      parseCardFields(JSON.stringify(["project", "bogus", "status", "project", 123])),
      ["status", "project"],
    );
  });

  it("keeps properties people added after the built-in ones", () => {
    assert.deepEqual(parseCardFields(JSON.stringify(["field:effort", "bogus", "status", "field:effort"])), ["status", "field:effort"]);
    assert.deepEqual(parseCardFields(JSON.stringify(["field:project"])), ["field:project"]);
  });

  it("renders useCardProperties and CardProperties on the server without window", () => {
    assert.equal(typeof globalThis.window, "undefined");
    let capturedFields: readonly CardField[] = [];

    function Harness({ showProject }: { showProject: boolean }) {
      const { fields, toggle } = useCardProperties("chibako:task-workspace:v1:tasks:view:all");
      capturedFields = fields;
      return React.createElement(CardProperties, { fields, toggle, showProject, properties: [] });
    }

    const html = renderToStaticMarkup(React.createElement(Harness, { showProject: true }));
    assert.deepEqual(capturedFields, ["status", "date", "priority"]);
    assert.match(html, /<button[^>]*type="button"[^>]*>/);
    assert.match(html, /Properties/);
  });
});
