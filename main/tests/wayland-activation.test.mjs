import { test } from "node:test";
import assert from "node:assert/strict";
import { observeActivation } from "../src/windowing/WaylandOverlayActivation.ts";

test("opening survives inventory's initial game focus and confirms on overlay", () => {
  let state = observeActivation("opening", "game", true);
  assert.equal(state, "opening");
  state = observeActivation(state, "overlay", false);
  assert.equal(state, "open");
});
test("activation may be acknowledged by inventory after compositor requests focus", () => {
  assert.equal(observeActivation("opening", "overlay", true), "open");
});
test("old game snapshot cannot dismiss confirmed overlay", () => {
  assert.equal(observeActivation("open", "game", true), "open");
});
test("actual return to game dismisses confirmed overlay", () => {
  assert.equal(observeActivation("open", "game", false), "closed");
});
test("game event while mapping does not abort opening", () => {
  assert.equal(observeActivation("opening", "game", false), "opening");
});
test("actual switch to unrelated app closes opening or open overlay", () => {
  assert.equal(observeActivation("opening", "other", false), "closed");
  assert.equal(observeActivation("open", "other", false), "closed");
});
test("late focus event does not reopen a dismissed overlay", () => {
  assert.equal(observeActivation("closed", "overlay", false), "closed");
});
