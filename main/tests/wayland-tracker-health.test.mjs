import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { TrackerHealth, runVerified, withDeadline } from "../src/windowing/WaylandTrackerHealth.ts";
import { buildKwinScript } from "../src/windowing/WaylandKwinScript.ts";

test("only the current fully initialized generation accepts callbacks", async () => {
  const h = new TrackerHealth();
  h.begin("old");
  assert.equal(h.accepts("old"), false);
  const old = h.waitReady("old", 100);
  h.begin("new");
  assert.equal(await old, false);
  assert.equal(h.markReady("old", true, 50), false);
  assert.equal(h.heartbeat("old", 50), false);
  assert.equal(h.accepts("new"), false);
  const ready = h.waitReady("new", 100);
  h.markReady("new", true, 50);
  assert.equal(await ready, true);
  assert.equal(h.accepts("old"), false);
  assert.equal(h.accepts("new"), true);
  h.invalidate();
  assert.equal(h.accepts("new"), false);
});

test("heartbeats keep an idle tracker healthy and expiration detects silent failure", () => {
  const h = new TrackerHealth();
  h.begin("gen");
  h.markReady("gen", true, 100);
  for (let t = 5100; t <= 3600100; t += 5000) {
    assert.equal(h.heartbeat("gen", t), true);
    assert.equal(h.failure(t + 4999, 16000), null);
  }
  assert.equal(h.failure(3616101, 16000), "heartbeat expired");
  h.begin("legacy");
  h.markReady("legacy", false, 0);
  assert.equal(h.hasHeartbeat, false);
  assert.equal(h.failure(3600000, 16000), null);
});

test("a successful numeric run without ready uses the manager fallback", async () => {
  let ack = false;
  const calls = [];
  const ready = await runVerified({
    run: async () => { calls.push("run"); },
    waitReady: async () => ack,
    canContinue: () => true,
    onFailure: (message) => calls.push(message),
    startManager: async () => { calls.push("start"); ack = true; },
  });
  assert.equal(ready, true);
  assert.deepEqual(calls, ["run", "run did not confirm initialization", "start"]);
});

test("ready path does not reload unrelated KWin scripts", async () => {
  let fallback = 0;
  assert.equal(await runVerified({
    run: async () => {},
    waitReady: async () => true,
    canContinue: () => true,
    onFailure: () => assert.fail(),
    startManager: async () => { fallback++; },
  }), true);
  assert.equal(fallback, 0);
});

test("unacknowledged or superseded runs cannot be treated as initialized", async () => {
  let current = true;
  let fallback = 0;
  const options = {
    run: async () => {},
    waitReady: async () => false,
    canContinue: () => current,
    onFailure: () => {},
    startManager: async () => { fallback++; },
  };
  assert.equal(await runVerified(options), false);
  assert.equal(fallback, 1);
  assert.equal(await runVerified({...options, waitReady: async () => { current = false; return false; }}), false);
  assert.equal(fallback, 1);
  await assert.rejects(withDeadline(new Promise(() => {}), 5, "test RPC"), /timed out/);
});

function signal() {
  const callbacks = [];
  return { connect: fn => callbacks.push(fn), fire: (...args) => callbacks.forEach(fn => fn(...args)) };
}

function fixture({timer = true, failRegistration = false, windowPresent = true} = {}) {
  const calls = [];
  const hotkeys = [];
  const timers = [];
  const game = {
    caption: "Path of Exile 2", resourceClass: "steam_app_2694490", active: true,
    frameGeometry: {x: 2, y: 3, width: 100, height: 200},
    frameGeometryChanged: signal(), activeChanged: signal(), closed: signal(),
  };
  const workspace = {
    windowList: () => windowPresent ? [game] : [],
    activeWindow: windowPresent ? game : null,
    windowAdded: signal(), windowActivated: signal(), cursorPosChanged: signal(),
    cursorPos: {x: 10, y: 11},
  };
  class FakeTimer {
    timeout = signal();
    start(ms) { timers.push({ms, tick: () => this.timeout.fire()}); }
  }
  const context = {
    workspace,
    callDBus: (...args) => calls.push(args.slice(3)),
    registerShortcut: (...args) => {
      if (failRegistration) throw Error("shortcut failure");
      hotkeys.push(args);
    },
    ...(timer ? {QTimer: FakeTimer} : {}),
  };
  return {calls, timers, hotkeys, game, workspace, context};
}

test("generated tracker announces ready only after registration, sends inventory and idle heartbeat", () => {
  const f = fixture();
  vm.runInNewContext(buildKwinScript(["Ctrl+D"], false, false, "g1"), f.context);
  assert.deepEqual(f.calls, [
    ["Hello", "g1", "begin"],
    ["Hello", "g1", "ready"],
    ["Present", "g1", true],
    ["Geometry", "g1", 2, 3, 100, 200],
    ["Focus", "g1", true],
    ["ActiveWindow", "g1", "game", true],
  ]);
  assert.equal(f.timers.length, 1);
  assert.equal(f.timers[0].ms, 5000);
  f.timers[0].tick();
  f.hotkeys[0][3]();
  f.workspace.cursorPosChanged.fire();
  assert.deepEqual(f.calls.slice(-3), [
    ["Heartbeat", "g1"], ["Hotkey", "g1", "Ctrl+D"], ["CursorPos", "g1", 10, 11],
  ]);
});

test("partial initialization does not advertise ready or publish focus", () => {
  const f = fixture({failRegistration: true});
  assert.throws(() => vm.runInNewContext(buildKwinScript(["Ctrl+D"], false, false, "g2"), f.context), /shortcut failure/);
  assert.deepEqual(f.calls, [["Hello", "g2", "begin"], ["Hello", "g2", "init-error: Error: shortcut failure"]]);
});

test("older KWin without QTimer still sends ready and missing game resets focus, not presence", () => {
  const f = fixture({timer: false, windowPresent: false});
  vm.runInNewContext(buildKwinScript([], false, false, "g3"), f.context);
  assert.deepEqual(f.calls, [
    ["Hello", "g3", "begin"], ["Hello", "g3", "ready-no-heartbeat"], ["Focus", "g3", false],
  ]);
  assert.equal(f.hotkeys.length, 0);
});
