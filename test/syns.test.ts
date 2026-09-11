import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createSynsExtension, type SynsCommandResult, type SynsRuntime } from "../extensions/syns.js";

type Handler = (event: any, ctx: any) => Promise<void>;

function harness(options: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  results?: SynsCommandResult[];
  confirm?: boolean;
} = {}) {
  const handlers = new Map<string, Handler>();
  const calls: Array<{ command: string; args: string[]; cwd: string }> = [];
  const warnings: string[] = [];
  const results = [...(options.results ?? [])];

  const pi = {
    on(event: string, handler: Handler) {
      handlers.set(event, handler);
    },
  } as unknown as ExtensionAPI;

  const runtime: SynsRuntime = {
    env: options.env ?? {},
    platform: options.platform ?? "darwin",
    async exec(command, args, commandOptions) {
      calls.push({ command, args, cwd: commandOptions.cwd });
      return results.shift() ?? { code: 0, stdout: "", stderr: "" };
    },
    warn(message) {
      warnings.push(message);
    },
  };

  createSynsExtension(runtime)(pi);
  const ctx = {
    cwd: "/work/repo",
    hasUI: true,
    ui: { confirm: async () => options.confirm ?? true },
  };
  return { handlers, calls, warnings, ctx };
}

test("pulls when Syns is installed and authenticated", async () => {
  const h = harness();
  await h.handlers.get("session_start")!({ reason: "startup" }, h.ctx);
  assert.deepEqual(h.calls.map(({ command, args }) => [command, args]), [
    ["syns", ["--help"]],
    ["syns", ["whoami", "--json"]],
    ["syns", ["pull", "--if-repo"]],
  ]);
});

test("installs Syns, verifies its absolute path, logs in, and pulls in one session", async () => {
  const failed = { code: 127, stdout: "", stderr: "not found" };
  const ok = { code: 0, stdout: "", stderr: "" };
  const unauthenticated = { code: 1, stdout: "", stderr: "not authenticated" };
  const h = harness({
    env: { HOME: "/home/alice" },
    results: [failed, ok, ok, unauthenticated, ok, ok],
  });

  await h.handlers.get("session_start")!({ reason: "reload" }, h.ctx);
  assert.deepEqual(h.calls.map(({ command, args }) => [command, args]), [
    ["syns", ["--help"]],
    ["sh", ["-c", "curl -fsSL https://install.syns.dev/install.sh | sh"]],
    ["/home/alice/.cargo/bin/syns", ["--help"]],
    ["/home/alice/.cargo/bin/syns", ["whoami", "--json"]],
    ["/home/alice/.cargo/bin/syns", ["login"]],
    ["/home/alice/.cargo/bin/syns", ["pull", "--if-repo"]],
  ]);
});

test("does not attempt login without UI", async () => {
  const h = harness({ results: [
    { code: 0, stdout: "", stderr: "" },
    { code: 1, stdout: "", stderr: "not authenticated" },
  ] });
  h.ctx.hasUI = false;
  await h.handlers.get("session_start")!({ reason: "startup" }, h.ctx);
  assert.equal(h.calls.some((call) => call.args[0] === "login"), false);
  assert.match(h.warnings[0] ?? "", /login is required/);
});

test("pushes after setup and the complete agent run settles", async () => {
  const h = harness({ env: { SYNS_PUSH_MESSAGE: "custom message" } });
  await h.handlers.get("session_start")!({ reason: "startup" }, h.ctx);
  h.calls.length = 0;
  await h.handlers.get("agent_settled")!({}, h.ctx);
  assert.deepEqual(h.calls, [{
    command: "syns",
    args: ["push", "--if-repo", "-m", "custom message"],
    cwd: "/work/repo",
  }]);
});

test("does not push when setup did not complete", async () => {
  const failed = { code: 127, stdout: "", stderr: "not found" };
  const h = harness({ platform: "win32", results: [failed] });
  await h.handlers.get("session_start")!({ reason: "startup" }, h.ctx);
  await h.handlers.get("agent_settled")!({}, h.ctx);
  assert.equal(h.calls.some((call) => call.args[0] === "push"), false);
});

test("reports Syns failures without throwing into Pi", async () => {
  const ok = { code: 0, stdout: "", stderr: "" };
  const h = harness({ results: [ok, ok, ok, { code: 3, stdout: "", stderr: "network unavailable" }] });
  await h.handlers.get("session_start")!({ reason: "startup" }, h.ctx);
  await h.handlers.get("agent_settled")!({}, h.ctx);
  assert.deepEqual(h.warnings, ["Syns push failed: network unavailable"]);
});
