import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

// Load the actual tracker class with only the external Electron/D-Bus
// transports replaced. Node's native TS transform also supports the class's
// parameter property, without adding test dependencies.
const dataModule = source => "data:text/javascript," + encodeURIComponent(source);
const electron = dataModule('export const app = {getPath: () => globalThis.__ee2Fixture.directory};');
const dbus = dataModule(`
  export const sessionBus = () => globalThis.__ee2Fixture.bus;
  export class Message {
    constructor(value) { Object.assign(this, value); }
    static newError(message, errorName, text) { return {message, errorName, text}; }
  }
  class Interface {
    static configureMembers(members) { this.members = members; }
  }
  export { Interface };
  const interfaces = { Interface };
  export { interfaces as interface };
`);
const source = stripTypeScriptTypes(readFileSync(new URL("../src/windowing/WaylandTracker.ts", import.meta.url), "utf8"), {mode: "transform"});
const links = {
  electron,
  "dbus-next": dbus,
  "../debug": dataModule("export function debug() {}"),
  "./WaylandTrackerHealth": new URL("../src/windowing/WaylandTrackerHealth.ts", import.meta.url).href,
  "./WaylandKwinScript": new URL("../src/windowing/WaylandKwinScript.ts", import.meta.url).href,
};
const { WaylandTracker } = await import(dataModule(source.replace(/from ["']([^"']+)["']/g, (all, name) =>
  links[name] ? "from " + JSON.stringify(links[name]) : all,
)));

function event() {
  const handlers = [];
  return { connect: handler => handlers.push(handler), fire: (...args) => handlers.forEach(handler => handler(...args)) };
}

class MockBus extends EventEmitter {
  commands = [];
  loaded = false;
  generation = null;
  runs = 0;
  starts = 0;
  registrations = [];
  noReady = false;
  missRun = false;
  game = {
    caption: "Path of Exile 2", resourceClass: "steam_app_2694490", active: true,
    frameGeometry: {x: 0, y: 0, width: 800, height: 600},
    frameGeometryChanged: event(), activeChanged: event(), closed: event(),
  };

  export(_path, iface) { this.iface = iface; }
  requestName() { return Promise.resolve(1); }
  addMethodHandler(handler) { this.guard = handler; }
  send(message) { this.denial = message; }
  disconnect() {}
  async getProxyObject() { return {getInterface: () => ({unregister: async () => {}})}; }

  async call(msg) {
    this.commands.push(msg);
    switch (msg.member) {
      case "AddMatch": return {body: []};
      case "GetNameOwner": return {body: [":1.17"]};
      case "unloadScript": this.loaded = false; this.generation = null; return {body: [true]};
      case "isScriptLoaded": return {body: [this.loaded]};
      case "loadScript":
        this.source = readFileSync(msg.body[0], "utf8");
        this.loaded = true;
        this.executed = false;
        return {body: [1]};
      case "run":
        this.runs++;
        if (this.missRun) { this.missRun = false; return {body: []}; }
        this.execute();
        return {body: []};
      case "start":
        this.starts++;
        this.execute();
        return {body: []};
      default: throw Error("Unexpected RPC " + msg.member);
    }
  }

  execute() {
    if (this.noReady || this.executed) return;
    this.executed = true;
    const bus = this;
    this.registrations = [];
    const workspace = {
      windowList: () => [this.game],
      activeWindow: this.game,
      windowAdded: event(), windowActivated: event(), cursorPosChanged: event(),
    };
    class QTimer {
      timeout = event();
      start() { bus.tick = () => this.timeout.fire(); }
    }
    vm.runInNewContext(this.source, {
      workspace, QTimer,
      registerShortcut: (...args) => this.registrations.push(args[2]),
      callDBus: (_svc, _obj, _iface, method, generation, ...args) => {
        this.generation = generation;
        this.iface[method](generation, ...args);
      },
    });
  }
}

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "ee2-tracker-test-"));
  const bus = new MockBus();
  const logs = [];
  globalThis.__ee2Fixture = {directory, bus};
  const tracker = new WaylandTracker({write: line => logs.push(line)});
  t.after(async () => {
    await tracker.dispose();
    rmSync(directory, {recursive: true, force: true});
    delete globalThis.__ee2Fixture;
  });
  return {tracker, bus, logs};
}

test("actual tracker handles a silent run, confirms manager fallback and pins sender", async t => {
  const {tracker, bus, logs} = await fixture(t);
  bus.missRun = true;
  await tracker.start();
  assert.equal(bus.runs, 1);
  assert.equal(bus.starts, 1);
  assert.equal(tracker.focused, true);
  assert.equal(tracker.present, true);
  assert.equal(tracker._health.isReady, true);
  assert.ok(logs.some(line => line.includes("missing ready handshake")));
  assert.ok(bus.commands.filter(m => m.path?.startsWith("/Scripting")).every(m => m.destination === ":1.17"));
  assert.equal(bus.guard({path: "/Tracker", sender: ":1.99"}), true);
  assert.equal(bus.denial.errorName, "org.freedesktop.DBus.Error.AccessDenied");
  assert.equal(bus.guard({path: "/Tracker", sender: ":1.17"}), false);
});

test("watchdog recovers a dead script and expired heartbeat without unpausing hotkeys", async t => {
  const {tracker, bus, logs} = await fixture(t);
  await tracker.start();
  await tracker.setShortcuts(["Ctrl+D"]);
  assert.deepEqual(bus.registrations, ["Ctrl+D"]);
  await tracker.pauseShortcuts();
  assert.deepEqual(bus.registrations, []);
  const previous = bus.generation;
  bus.loaded = false;
  await tracker._checkHealth();
  assert.notEqual(bus.generation, previous);
  assert.deepEqual(bus.registrations, []);
  bus.iface.Focus(previous, false);
  bus.iface.Present(previous, false);
  assert.equal(tracker.focused, true);
  assert.equal(tracker.present, true);
  const old = bus.generation;
  tracker._health.heartbeat(old, performance.now() - 17000);
  await tracker._checkHealth();
  assert.notEqual(bus.generation, old);
  assert.ok(logs.some(line => line.includes("heartbeat expired")));
  assert.deepEqual(bus.registrations, []);
  await tracker.resumeShortcuts(false);
  assert.deepEqual(bus.registrations, ["Ctrl+D"]);
});

test("healthy idle script is not reloaded, and a KWin owner change fails closed", async t => {
  const {tracker, bus} = await fixture(t);
  await tracker.start();
  const generation = bus.generation;
  bus.tick();
  await tracker._checkHealth();
  assert.equal(bus.generation, generation);
  const before = bus.commands.length;
  bus.emit("message", {
    sender: "org.freedesktop.DBus", interface: "org.freedesktop.DBus",
    member: "NameOwnerChanged", body: ["org.kde.KWin", ":1.17", ":1.19"],
  });
  bus.iface.Focus(generation, true);
  await tracker._checkHealth();
  assert.equal(tracker.focused, false);
  assert.equal(bus.commands.length, before);
});

test("three unconfirmed loads fail closed with cleanup, then a later watchdog can recover", async t => {
  const {tracker, bus, logs} = await fixture(t);
  bus.noReady = true;
  tracker._health.waitReady = async () => false; // no real-time sleeps for this failure simulation
  await tracker.start();
  assert.equal(bus.runs, 3);
  assert.equal(bus.starts, 1);
  assert.equal(bus.loaded, false);
  assert.equal(tracker.focused, false);
  assert.equal(tracker._health.isReady, false);
  assert.ok(logs.some(line => line.includes("watchdog will retry")));
  const before = bus.runs;
  await tracker._checkHealth(); // cooldown
  assert.equal(bus.runs, before);
  bus.noReady = false;
  tracker._retryAfter = 0;
  // Restore normal matching-generation acknowledgement.
  delete tracker._health.waitReady;
  await tracker._checkHealth();
  assert.equal(bus.runs, before + 1);
  assert.equal(tracker.focused, true);
  assert.equal(tracker._health.isReady, true);
});
