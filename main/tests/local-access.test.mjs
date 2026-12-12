import test from "node:test";
import assert from "node:assert/strict";
import { configureLocalAccess, localOriginAllowed, clientUrl, roleForToken } from "../src/LocalAccess.ts";
import { decodeClientEvent } from "../src/IpcValidation.ts";
configureLocalAccess(45678);
test("distinct 256-bit capabilities and correct role", () => {
  const token = role => new URLSearchParams(new URL(clientUrl(45678, role)).hash.slice(1)).get("ee2-session");
  assert.notEqual(token("overlay"),token("browser"));
  assert.equal(roleForToken(token("overlay")), "overlay");
  assert.equal(roleForToken(token("browser")), "browser");
  assert.equal(roleForToken("0".repeat(64)), undefined);
});
test("reject foreign origin, host and missing WS Origin", () => {
  assert.equal(localOriginAllowed("localhost:45678","http://localhost:45678",true),true);
  assert.equal(localOriginAllowed("localhost:45678","https://evil.example",true),false);
  assert.equal(localOriginAllowed("localhost:45678","http://localhost:1234",true),false);
  assert.equal(localOriginAllowed("evil.example:45678","http://evil.example:45678",true),false);
  assert.equal(localOriginAllowed("localhost:45678",undefined,true),false);
});
test("reject malformed and wrong-direction messages", () => {
  for (const text of ["{","null",'{"name":"MAIN->CLIENT::item-text"}','{"name":"CLIENT->MAIN::update-host-config","payload":{}}']) assert.equal(decodeClientEvent(text,"overlay"),undefined);
});
test("browser cannot assert overlay identity or send overlay commands", () => {
  const focus = JSON.stringify({name:"OVERLAY->MAIN::focus-game"});
  assert.equal(decodeClientEvent(focus,"browser"),undefined);
  assert.ok(decodeClientEvent(focus,"overlay"));
  assert.deepEqual(decodeClientEvent(JSON.stringify({name:"CLIENT->MAIN::used-recently",payload:{isOverlay:true}}),"browser")?.payload,{isOverlay:false});
});
