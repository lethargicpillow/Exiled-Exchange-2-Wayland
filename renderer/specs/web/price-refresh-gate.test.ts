import { describe, expect, it } from "vitest";
import { PriceRefreshGate } from "@/web/background/PriceRefreshGate";

const RETRY = 4 * 60 * 1000;
const UPDATE = 31 * 60 * 1000;
describe("market overview refresh", () => {
  it("does not start overlapping refreshes, even if forced", () => {
    const gate = new PriceRefreshGate(RETRY, UPDATE);
    gate.select("pc-ggg:League");
    expect(gate.begin(0, false, true)).toBeDefined();
    expect(gate.begin(1, false, true)).toBeUndefined();
    expect(gate.begin(2, true, true)).toBeUndefined();
  });
  it("enforces failure cooldown on every hotkey and force path", () => {
    const gate = new PriceRefreshGate(RETRY, UPDATE);
    gate.select("pc-ggg:League");
    const request = gate.begin(0, true, false)!;
    expect(gate.finish(request, false, 100)).toBe(true);
    for (const force of [false, true]) {
      expect(gate.begin(101, force, true)).toBeUndefined();
      expect(gate.begin(100 + RETRY - 1, force, true)).toBeUndefined();
    }
    expect(gate.begin(100 + RETRY, false, true)).toBeDefined();
  });
  it("retains normal successful update and interest intervals", () => {
    const gate = new PriceRefreshGate(RETRY, UPDATE);
    gate.select("pc-ggg:League");
    expect(gate.begin(0, false, false)).toBeUndefined();
    const request = gate.begin(1, true, false)!;
    gate.finish(request, true, 10);
    expect(gate.begin(10 + UPDATE - 1, false, true)).toBeUndefined();
    expect(gate.begin(10 + UPDATE, false, true)).toBeDefined();
  });
  it("invalidates old completion and starts a new league immediately", () => {
    const gate = new PriceRefreshGate(RETRY, UPDATE);
    gate.select("pc-ggg:Old");
    const old = gate.begin(0, true, false)!;
    gate.select("pc-ggg:New");
    expect(old.signal.aborted).toBe(true);
    const next = gate.begin(1, true, false)!;
    expect(gate.finish(old, false, 2)).toBe(false);
    expect(gate.owns(next)).toBe(true);
    expect(gate.finish(next, true, 3)).toBe(true);
    gate.select(undefined);
    expect(gate.begin(4, true, true)).toBeUndefined();
  });
});
