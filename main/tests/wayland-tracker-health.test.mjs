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

test("activation restores focus even when the initially tracked game window is stale", () => {
  const f = fixture();
  const splash = { ...f.game, active: false, frameGeometry: {x: 2338, y: 118, width: 842, height: 601},
    frameGeometryChanged: signal(), activeChanged: signal(), closed: signal() };
  const other = { caption: "Terminal" };
  f.game.active = false;
  f.game.frameGeometry = {x: 2560, y: 0, width: 2560, height: 1440};
  f.workspace.windowList = () => [splash, f.game];
  f.workspace.activeWindow = other;
  vm.runInNewContext(buildKwinScript([], false, false, "restart"), f.context);
  assert.deepEqual(f.calls.slice(-3), [
    ["Geometry", "restart", 2560, 0, 2560, 1440],
    ["Focus", "restart", false],
    ["ActiveWindow", "restart", "other", true],
  ]);

  // The actual log had windowActivated(game) but no per-window activeChanged.
  f.workspace.activeWindow = f.game;
  f.workspace.windowActivated.fire(f.game);
  assert.deepEqual(f.calls.slice(-2), [
    ["Focus", "restart", true], ["ActiveWindow", "restart", "game", false],
  ]);
  const count = f.calls.length;
  splash.activeChanged.fire();
  splash.frameGeometryChanged.fire();
  splash.closed.fire();
  assert.equal(f.calls.length, count);

  f.workspace.activeWindow = other;
  f.workspace.windowActivated.fire(other);
  assert.deepEqual(f.calls.slice(-2), [
    ["Focus", "restart", false], ["ActiveWindow", "restart", "other", false],
  ]);
  f.workspace.activeWindow = f.game;
  f.workspace.windowActivated.fire(f.game);
  assert.deepEqual(f.calls.slice(-2), [
    ["Focus", "restart", true], ["ActiveWindow", "restart", "game", false],
  ]);
  f.game.closed.fire();
  assert.deepEqual(f.calls.slice(-2), [["Present", "restart", false], ["Focus", "restart", false]]);
});

test("activation selects the correct game geometry even if a different matching window is larger", () => {
  const f = fixture();
  const second = { ...f.game, active: false, frameGeometry: {x: 400, y: 300, width: 75, height: 125},
    frameGeometryChanged: signal(), activeChanged: signal(), closed: signal() };
  f.workspace.windowList = () => [f.game, second];
  vm.runInNewContext(buildKwinScript(["Ctrl+D"], false, false, "multi"), f.context);
  f.workspace.activeWindow = second;
  f.workspace.windowActivated.fire(second);
  assert.deepEqual(f.calls.slice(-2), [
    ["Geometry", "multi", 400, 300, 75, 125], ["ActiveWindow", "multi", "game", false],
  ]);
  const count = f.calls.length;
  f.game.frameGeometryChanged.fire();
  f.game.activeChanged.fire();
  assert.equal(f.calls.length, count);
  f.hotkeys[0][3]();
  assert.deepEqual(f.calls.at(-1), ["Hotkey", "multi", "Ctrl+D"]);

  // A selected window disappears while another game candidate remains.
  second.closed.fire();
  assert.deepEqual(f.calls.slice(-2), [
    ["Geometry", "multi", 2, 3, 100, 200], ["Focus", "multi", false],
  ]);
  assert.equal(f.calls.filter(call => call[0] === "Present" && call[2] === false).length, 0);
  f.workspace.activeWindow = f.game;
  f.workspace.windowActivated.fire(f.game);
  assert.deepEqual(f.calls.slice(-2), [
    ["Focus", "multi", true], ["ActiveWindow", "multi", "game", false],
  ]);
});

test("game appearing after launch is discovered even if its activation signal arrives before windowAdded", () => {
  const f = fixture({windowPresent: false});
  vm.runInNewContext(buildKwinScript([], false, false, "later"), f.context);
  f.workspace.activeWindow = f.game;
  f.workspace.windowActivated.fire(f.game);
  assert.deepEqual(f.calls.slice(-4), [
    ["Present", "later", true], ["Geometry", "later", 2, 3, 100, 200],
    ["Focus", "later", true], ["ActiveWindow", "later", "game", false],
  ]);
  const count = f.calls.length;
  f.workspace.windowAdded.fire(f.game);
  assert.equal(f.calls.length, count);
  f.game.closed.fire();
  assert.deepEqual(f.calls.slice(-2), [["Present", "later", false], ["Focus", "later", false]]);
});

test("resume selects the largest remaining game window rather than a stale splash", () => {
  const f = fixture();
  const splash = { ...f.game, active: false, frameGeometry: {x: 33, y: 44, width: 25, height: 25},
    frameGeometryChanged: signal(), activeChanged: signal(), closed: signal() };
  f.workspace.windowList = () => [splash, f.game];
  f.workspace.activeWindow = {caption: "EE2 Wayland Overlay"};
  vm.runInNewContext(buildKwinScript(["Ctrl+D"], true, false, "resume"), f.context);
  assert.equal(f.workspace.activeWindow, f.game);
  assert.deepEqual(f.calls.slice(-2), [
    ["Focus", "resume", true], ["ActiveWindow", "resume", "game", true],
  ]);
});
