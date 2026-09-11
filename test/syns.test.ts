import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createSynsExtension, type SynsRuntime } from "../extensions/syns.js";

type Handler = (event: any, ctx: any) => Promise<void>;

function harness(env: NodeJS.ProcessEnv = {}) {
  const handlers = new Map<string, Handler>();
  const calls: Array<{ command: string; args: string[]; cwd: string }> = [];
  const warnings: string[] = [];
  let nextResult = { code: 0, stdout: "", stderr: "" };

  const pi = {
    on(event: string, handler: Handler) {
      handlers.set(event, handler);
    },
  } as unknown as ExtensionAPI;

  const runtime: SynsRuntime = {
    env,
    async exec(command, args, options) {
      calls.push({ command, args, cwd: options.cwd });
      return nextResult;
    },
    warn(message) {
      warnings.push(message);
    },
  };

  createSynsExtension(runtime)(pi);
  return { handlers, calls, warnings, setResult: (result: typeof nextResult) => { nextResult = result; } };
}

test("pulls when a Pi session starts", async () => {
  const h = harness();
  await h.handlers.get("session_start")!({ reason: "startup" }, { cwd: "/work/repo" });
  assert.deepEqual(h.calls, [{ command: "syns", args: ["pull", "--if-repo"], cwd: "/work/repo" }]);
});

test("does not pull when extensions reload", async () => {
  const h = harness();
  await h.handlers.get("session_start")!({ reason: "reload" }, { cwd: "/work/repo" });
  assert.equal(h.calls.length, 0);
});

test("pushes after the complete agent run settles", async () => {
  const h = harness({ SYNS_PUSH_MESSAGE: "custom message" });
  await h.handlers.get("agent_settled")!({}, { cwd: "/work/repo" });
  assert.deepEqual(h.calls, [{
    command: "syns",
    args: ["push", "--if-repo", "-m", "custom message"],
    cwd: "/work/repo",
  }]);
});

test("uses the Pi default push message", async () => {
  const h = harness();
  await h.handlers.get("agent_settled")!({}, { cwd: "/work/repo" });
  assert.equal(h.calls[0]?.args.at(-1), "pi session");
});

test("reports Syns failures without throwing into Pi", async () => {
  const h = harness();
  h.setResult({ code: 3, stdout: "", stderr: "network unavailable" });
  await h.handlers.get("agent_settled")!({}, { cwd: "/work/repo" });
  assert.deepEqual(h.warnings, ["Syns push failed: network unavailable"]);
});
