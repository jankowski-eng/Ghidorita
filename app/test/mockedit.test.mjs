import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import WebSocket from "ws";

// The mock sidecar edits like the real one (undo names, undo {expect}, search order).
const proc = spawn(process.execPath, [new URL("../mock/server.mjs", import.meta.url).pathname], { stdio: ["pipe", "pipe", "inherit"] });
const port = await new Promise((res) => proc.stdout.once("data", (d) => res(+String(d).trim())));
const ws = new WebSocket(`ws://127.0.0.1:${port}/x`);
await new Promise((r) => ws.once("open", r));
const notes = []; const waiters = new Map(); let nid = 0;
ws.on("message", (d) => { const m = JSON.parse(d); if (m.id === undefined) notes.push(m); else waiters.get(m.id)(m); });
const call = (method, params = {}) => new Promise((res) => { const id = ++nid; waiters.set(id, res); ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params })); });
const ok = async (m, p) => { const r = await call(m, p); assert.ok("result" in r, JSON.stringify([m, p, r])); return r.result; };
const err = async (m, p, code = -32602) => { const r = await call(m, p); assert.equal(r.error?.code, code, JSON.stringify([m, p, r])); };
test.after(() => { ws.close(); proc.kill(); });

test("mock edits like the sidecar: a no-op edit has no undoName or undo step, undo {expect: null} is absent, exact search sorts by address", async () => {
  await ok("open_binary", { path: "/x/prog", analysis: "blocking" });
  const f = { entry: "0x401000" };
  const first = await ok("set_comment", { address: f.entry, kind: "eol", text: "hi" });
  assert.equal(first.undoName, "Set comment");
  const again = await ok("set_comment", { address: f.entry, kind: "eol", text: "hi" });
  assert.equal(again.undoName, undefined);
  const st = await ok("undo_state"); assert.equal(st.undoName, "Set comment");
  assert.equal((await ok("undo", { expect: null })).canRedo, true); // null = absent: undoes the top step
  const hits = await ok("search_symbols", { query: "FUN_", exact: true });
  const addrs = hits.map((h) => parseInt(h.address, 16));
  assert.deepEqual(addrs, [...addrs].sort((a, b) => a - b));
});
