import test from "node:test";
import assert from "node:assert/strict";
import { runClipboardOwner } from "../src/shortcuts/ClipboardOwner.ts";

test("clipboard owner may retain stderr without blocking launcher", () => {
  runClipboardOwner("/bin/sh",
    ["-c", "cat >/dev/null; (sleep 1) </dev/null >/dev/null & exit 0"],
    "test-marker", process.env);
});
test("clipboard launcher nonzero exit is not accepted", () => {
  assert.throws(() => runClipboardOwner("/bin/sh", ["-c", "exit 7"], "", process.env), /exit 7/);
});
test("clipboard launcher timeout is not accepted", () => {
  assert.throws(() => runClipboardOwner("/bin/sh", ["-c", "exec sleep 2"], "", process.env), /ETIMEDOUT/);
});
test("clipboard launcher missing executable is not accepted", () => {
  assert.throws(() => runClipboardOwner("/nonexistent/ee2-clipboard-owner", [], "", process.env), /ENOENT/);
});
