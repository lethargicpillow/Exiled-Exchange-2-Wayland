import test from "node:test";
import assert from "node:assert/strict";
import { ExclusiveCopy } from "../src/shortcuts/ExclusiveCopy.ts";
import { captureWaylandItem } from "../src/shortcuts/WaylandClipboardTransaction.ts";
test("no input after focus loss, no queued stale copy", async () => {
  const calls = [];
  let finish;
  const copy = new ExclusiveCopy(args => {calls.push(args); return new Promise(r=>finish=r)}, ()=>{});
  await assert.rejects(copy.run(()=>false,20), /lost focus/);
  assert.equal(calls.length,0);
  const a=copy.run(()=>true,20);
  await assert.rejects(copy.run(()=>true,20),/Previous input/);
  assert.equal(calls.length,1);
  finish(); await a;
  await copy.stop();
  await assert.rejects(copy.run(()=>true,20),/disabled/);
});
test("failed batch releases only keys and disables after cleanup failure", async () => {
  const calls=[];
  const copy=new ExclusiveCopy(async args=>{calls.push(args);throw Error("failure")},()=>{});
  await assert.rejects(copy.run(()=>true,20),/failure/);
  assert.equal(calls.length,2);
  assert.ok(calls[1].slice(3).every(x=>x.endsWith(":0")));
  await assert.rejects(copy.run(()=>true,20),/disabled/);
});
function fixture(original="old") {
  let value=original, time=0;
  const writes=[];
  const t={readInitial:()=>value, read:async()=>value, write:x=>{value=x;writes.push(x)},
    synthesize:()=>{value="item:gloves"},stillValid:()=>true,isItem:x=>x.startsWith("item:"),
    sleep:async ms=>{time+=ms}, now:()=>time,marker:"marker:unique",initialDelay:12,pollDelay:12,limit:48,restore:true,log:()=>{}};
  return {t,writes,set:x=>value=x,get:()=>value};
}
test("capture fresh item and restore original text",async()=>{
  const f=fixture("item:old");
  assert.equal(await captureWaylandItem(f.t),"item:gloves");
  assert.deepEqual(f.writes,["marker:unique","item:old"]);
});
test("failure restores exact own marker even with restore off",async()=>{
  const f=fixture();f.t.restore=false;f.t.synthesize=()=>{};
  await assert.rejects(captureWaylandItem(f.t),/timed out/);
  assert.equal(f.get(),"old");
});
test("failure never restores over newer unrelated selection",async()=>{
  const f=fixture();f.t.synthesize=()=>f.set("other");
  await assert.rejects(captureWaylandItem(f.t),/non-item/);
  assert.equal(f.get(),"other");
});
test("preparation failure does not synthesize",async()=>{
  const f=fixture();let sent=false;
  f.t.stillValid=()=>false;f.t.synthesize=()=>{sent=true};
  await assert.rejects(captureWaylandItem(f.t),/lost focus/);
  assert.equal(sent,false);assert.equal(f.get(),"old");
});
test("stale previous item is not accepted before marker acknowledgement",async()=>{
  const f=fixture("item:old");let sent=false;
  f.t.write=()=>{};f.t.synthesize=()=>{sent=true};
  await assert.rejects(captureWaylandItem(f.t),/not acknowledged/);
  assert.equal(sent,false);
});
test("input failure restores marker",async()=>{
  const f=fixture();f.t.synthesize=()=>Promise.reject(Error("input failed"));
  await assert.rejects(captureWaylandItem(f.t),/input failed/);
  assert.equal(f.get(),"old");
});
