// Colour maths (web/src/viewer/colour.js) and the map palette's contrast (state.js COL, viewer.css).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hexToRgb, contrast, ensureContrast, over } from "../../src/viewer/colour.js";
import { COL } from "../../src/viewer/state.js";

const SURFACE = "#161D21", PAGE = "#0F1417";

test("contrast ratio: the WCAG formula", () => {
  assert.equal(Math.round(contrast("#FFFFFF", "#000000") * 100) / 100, 21);
  assert.equal(contrast("#777", "#777"), 1);
  assert.deepEqual(hexToRgb("#abc"), [170, 187, 204]);
  assert.equal(hexToRgb("red"), null);
  assert.equal(hexToRgb("#12345"), null);
});

test("ensureContrast keeps colours that pass and lifts ones that don't", () => {
  assert.equal(ensureContrast("#D4D4D4", "#0A0E10"), "#D4D4D4");
  const lifted = ensureContrast("#646695", "#0A0E10");
  assert.notEqual(lifted, "#646695");
  assert.ok(contrast(lifted, "#0A0E10") >= 4.5);
  assert.ok(contrast(ensureContrast("#EEEEEE", "#FFFFFF"), "#FFFFFF") >= 4.5, "on a light background it darkens");
  assert.equal(ensureContrast("nope", "#000000"), null);
});

test("the map palette: labels and nodes AA on the dark theme, graphics at least 3:1", () => {
  // text: graph labels (viewer.css --label), 2D box text and sub-text
  assert.ok(contrast("#D5DCD8", SURFACE) >= 4.5 && contrast("#D5DCD8", PAGE) >= 4.5);
  assert.ok(contrast(over("#D5DCD8", 0.7, SURFACE), SURFACE) >= 4.5, "a far label in 3D (opacity .7) still passes");
  assert.ok(contrast(COL.boxText, COL.boxFill) >= 4.5);
  assert.ok(contrast(COL.boxSub, COL.boxFill) >= 4.5);
  // graphics (WCAG 1.4.11): node dots and outlines, import and route arrowheads
  for (const k of ["node", "link", "route", "routeAhead", "accent", "warn"]) {
    assert.ok(contrast(COL[k], SURFACE) >= 3 && contrast(COL[k], PAGE) >= 3, `${k} ${COL[k]}`);
  }
});
