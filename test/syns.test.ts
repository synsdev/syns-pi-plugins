import assert from "node:assert/strict";
import { delimiter } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createSynsExtension, type SynsResult, type SynsRuntime } from "../extensions/syns.js";

type Handler = (event: any, ctx: any) => Promise<any>;

const INSTRUCTION = [
  "The repository alice/proj advanced while this working copy held local work. Your local work is preserved: nothing was published and nothing was discarded.",
  "",
  "Recovery id: rec-1",
  "Publish it with: syns resolution continue — continuing is what publishes; nothing is published until it runs.",
].join("\n");

const ok: SynsResult = { code: 0, output: "" };

const LINE = "This folder is a Syns workspace, shown on syns.dev. Before you build or change its pages, run `syns guide`.";
const PULLED: SynsResult = { code: 0, output: "Pulled alice/proj: 1 downloaded, 2 unchanged, 0 deleted" };

function harness(options: {
  env?: NodeJS.ProcessEnv;
  results?: SynsResult[];
  hasUI?: boolean;
  onPath?: boolean;
  installsTo?: string;
  /** Where the CLI already is, off PATH. */
  at?: string;
  platform?: NodeJS.Platform;
  /** The exit of `syns guide --help`: 0 on a CLI that has the command, 2 on one that does not. */
  guideCode?: number;
} = {}) {
  const handlers = new Map<string, Handler>();
  const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
  const notices: string[] = [];
  const warnings: string[] = [];
  const followUps: Array<{ content: unknown; options: unknown }> = [];
  const results = [...(options.results ?? [])];
  const env: NodeJS.ProcessEnv = { HOME: "/home/alice", ...options.env };
  let installed: string | null = options.at ?? null;
  let pending = false;

  const runtime: SynsRuntime = {
    env,
    platform: options.platform ?? "darwin",
    async run(command, args, runOptions) {
      calls.push({ command, args, env: runOptions.env });
      if (args[0] === "--help") return { code: options.onPath === false ? 127 : 0, output: "" };
      if (args[0] === "guide") return { code: options.guideCode ?? 0, output: "" };
      if (command === "sh") {
        installed = options.installsTo ?? null;
        return { code: installed ? 0 : 1, output: "" };
      }
      return results.shift() ?? ok;
    },
    exists: (path) => path === installed,
    warn: (message) => { warnings.push(message); },
  };

  const pi = {
    on(event: string, handler: Handler) { handlers.set(event, handler); },
    sendUserMessage(content: unknown, sendOptions: unknown) { followUps.push({ content, options: sendOptions }); },
  } as unknown as ExtensionAPI;
  createSynsExtension(runtime)(pi);

  const ctx = {
    cwd: "/work/repo",
    hasUI: options.hasUI ?? true,
    ui: { notify: (message: string) => { notices.push(message); } },
    sessionManager: { getSessionId: () => "sess-1" },
    hasPendingMessages: () => pending,
    signal: undefined as AbortSignal | undefined,
  };
  const syncs = () => calls.filter((call) => call.args[0] === "pull" || call.args[0] === "sync");
  return {
    env,
    calls,
    syncs,
    notices,
    warnings,
    followUps,
    answers: (...more: SynsResult[]) => { results.push(...more); },
    queued: (value: boolean) => { pending = value; },
    start: () => handlers.get("session_start")!({ reason: "startup" }, ctx),
    beforeAgentStart: () => handlers.get("before_agent_start")!({ type: "before_agent_start", prompt: "hi", systemPrompt: "" }, ctx),
    end: (messages: unknown[] = []) => handlers.get("agent_end")!({ type: "agent_end", messages }, ctx),
  };
}

const provenance = (env: NodeJS.ProcessEnv) => [env.SYNS_INTEGRATION, env.SYNS_RUN, env.SYNS_TRIGGER];

test("a session start pulls with start provenance and says nothing when it lands", async () => {
  const h = harness({ results: [{ code: 0, output: "Pulled alice/proj: 1 downloaded, 2 unchanged, 0 deleted" }] });
  await h.start();
  assert.deepEqual(h.syncs().map((call) => [call.command, call.args]), [["syns", ["pull", "--if-repo"]]]);
  assert.deepEqual(provenance(h.syncs()[0].env), ["pi", "sess-1", "start"]);
  assert.deepEqual([h.notices, h.warnings, h.followUps], [[], [], []]);
});

test("the agent's own shell gets the session's provenance with the trigger agent", async () => {
  const h = harness();
  await h.start();
  assert.deepEqual(provenance(h.env), ["pi", "sess-1", "agent"]);
});

test("an agent run's end syncs with finish provenance and says nothing when it lands", async () => {
  const h = harness();
  await h.start();
  h.answers({ code: 0, output: "Synced alice/proj: published 1a2b3c4d (version 2)" }, ok);
  await h.end();
  await h.end();
  assert.deepEqual(h.syncs().slice(1).map((call) => call.args), [["sync", "--if-repo"], ["sync", "--if-repo"]]);
  assert.deepEqual(provenance(h.syncs()[1].env), ["pi", "sess-1", "finish"]);
  assert.deepEqual([h.notices, h.warnings, h.followUps], [[], [], []]);
});

test("provenance the person set wins everywhere", async () => {
  const h = harness({ env: { SYNS_INTEGRATION: "my-rig", SYNS_TRIGGER: "cron" } });
  await h.start();
  await h.end();
  assert.deepEqual(provenance(h.syncs()[0].env), ["my-rig", "sess-1", "cron"]);
  assert.deepEqual(provenance(h.syncs()[1].env), ["my-rig", "sess-1", "cron"]);
  assert.deepEqual(provenance(h.env), ["my-rig", "sess-1", "cron"]);
});

test("a run with messages still queued does not sync yet", async () => {
  const h = harness();
  await h.start();
  h.queued(true);
  await h.end();
  assert.equal(h.syncs().length, 1);
});

test("resolution required at a run's end continues the agent once per turn, and again after the next prompt", async () => {
  const h = harness();
  await h.start();
  await h.beforeAgentStart();
  h.answers({ code: 4, output: INSTRUCTION }, { code: 4, output: INSTRUCTION }, { code: 4, output: INSTRUCTION });
  await h.end();
  await h.end();
  assert.deepEqual(h.followUps, [{ content: INSTRUCTION, options: { deliverAs: "followUp" } }]);
  assert.deepEqual(h.notices, [`Syns: a resolution is still pending after the agent was asked once this turn.\n\n${INSTRUCTION}`]);
  await h.beforeAgentStart();
  await h.end();
  assert.equal(h.followUps.length, 2);
});

test("a run the person aborted is not continued", async () => {
  const h = harness();
  await h.start();
  h.answers({ code: 4, output: INSTRUCTION });
  await h.end([{ role: "assistant", stopReason: "aborted" }]);
  assert.equal(h.followUps.length, 0);
  assert.equal(h.notices[0], `Syns: ${INSTRUCTION}`);
});

test("a resolution pending at session start reaches the first prompt once", async () => {
  const h = harness({ results: [{ code: 4, output: INSTRUCTION }], guideCode: 2 });
  await h.start();
  const first = await h.beforeAgentStart();
  assert.equal(first.message.customType, "syns-resolution");
  assert.equal(first.message.content, `A Syns resolution is pending in this folder. Finish it before new work.\n\n${INSTRUCTION}`);
  assert.equal(await h.beforeAgentStart(), undefined);
});

test("a session start that lands in a Syns folder tells the model, hidden, to run syns guide, once", async () => {
  const h = harness({ results: [PULLED] });
  await h.start();
  assert.ok(h.calls.some((call) => call.args.join(" ") === "guide --help"));
  const first = await h.beforeAgentStart();
  assert.deepEqual(first, { message: { customType: "syns-guide", content: LINE, display: false } });
  assert.equal(await h.beforeAgentStart(), undefined);
  assert.deepEqual([h.notices, h.warnings, h.followUps], [[], [], []]);
});

test("outside a Syns folder the session start names nothing", async () => {
  const h = harness({ results: [ok] });
  await h.start();
  assert.equal(await h.beforeAgentStart(), undefined);
  assert.ok(!h.calls.some((call) => call.args[0] === "guide"));
});

test("a resolution pending at session start is followed by the line naming syns guide", async () => {
  const h = harness({ results: [{ code: 4, output: INSTRUCTION }] });
  await h.start();
  const first = await h.beforeAgentStart();
  assert.deepEqual(first, {
    message: {
      customType: "syns-resolution",
      content: `A Syns resolution is pending in this folder. Finish it before new work.\n\n${INSTRUCTION}\n\n${LINE}`,
      display: true,
    },
  });
});

test("a CLI without syns guide gets no line", async () => {
  const landed = harness({ results: [PULLED], guideCode: 2 });
  await landed.start();
  assert.equal(await landed.beforeAgentStart(), undefined);
  const pending = harness({ results: [{ code: 4, output: INSTRUCTION }], guideCode: 2 });
  await pending.start();
  const first = await pending.beforeAgentStart();
  assert.equal(first.message.content, `A Syns resolution is pending in this folder. Finish it before new work.\n\n${INSTRUCTION}`);
});

test("each failure is shown to the person with the CLI's own line and never continues the agent", async () => {
  const lines = [
    { code: 1, output: "error: authentication required — run 'syns login' first" },
    { code: 3, output: "error: could not reach server at http://127.0.0.1:8099" },
    { code: 1, output: "error: server error (422): validation_error" },
    { code: 5, output: "error: attention required for alice/proj: the repository kept moving past every continuation round" },
  ];
  const h = harness();
  await h.start();
  h.answers(...lines);
  for (let i = 0; i < lines.length; i++) await h.end();
  assert.deepEqual(h.notices, lines.map(({ output }) => `Syns: ${output}`));
  assert.equal(h.followUps.length, 0);
});

test("without a UI a failure goes to the warning stream", async () => {
  const h = harness({ hasUI: false, results: [{ code: 3, output: "error: could not reach server at http://x" }] });
  await h.start();
  assert.deepEqual(h.warnings, ["Syns: error: could not reach server at http://x"]);
});

test("a missing CLI is installed once and run from where it landed", async () => {
  const h = harness({ onPath: false, installsTo: "/home/alice/.cargo/bin/syns" });
  await h.start();
  assert.deepEqual(h.calls.map((call) => [call.command, call.args[0]]), [
    ["syns", "--help"],
    ["sh", "-c"],
    ["/home/alice/.cargo/bin/syns", "pull"],
  ]);
});

for (const [where, at, env] of [
  ["~/.cargo/bin", "/home/alice/.cargo/bin/syns", {}],
  ["$CARGO_HOME/bin", "/opt/cargo/bin/syns", { CARGO_HOME: "/opt/cargo" }],
] as const) {
  test(`a CLI in ${where}, off PATH, is found: the session start pulls and a run's end syncs`, async () => {
    const h = harness({ onPath: false, at, env });
    await h.start();
    await h.end();
    assert.deepEqual(h.calls.map((call) => [call.command, call.args[0]]), [
      ["syns", "--help"],
      [at, "pull"],
      [at, "sync"],
    ]);
    assert.deepEqual([h.notices, h.warnings], [[], []]);
  });
}

test("a missing CLI installed into $CARGO_HOME/bin is run from there in the same session start", async () => {
  const h = harness({ onPath: false, env: { CARGO_HOME: "/opt/cargo" }, installsTo: "/opt/cargo/bin/syns" });
  await h.start();
  assert.deepEqual(h.calls.map((call) => [call.command, call.args[0]]), [
    ["syns", "--help"],
    ["sh", "-c"],
    ["/opt/cargo/bin/syns", "pull"],
  ]);
});

test("a CLI on PATH wins over one in ~/.cargo/bin", async () => {
  const h = harness({ at: "/home/alice/.cargo/bin/syns", env: { PATH: "/usr/bin:/bin" } });
  await h.start();
  await h.end();
  assert.deepEqual(h.syncs().map((call) => call.command), ["syns", "syns"]);
  assert.equal(h.env.PATH, "/usr/bin:/bin");
});

test("a CLI found off PATH is put on the agent's own PATH, once", async () => {
  const h = harness({ onPath: false, at: "/home/alice/.cargo/bin/syns", env: { PATH: "/usr/bin:/bin" } });
  await h.start();
  await h.start();
  assert.equal(h.env.PATH, ["/usr/bin", "/bin", "/home/alice/.cargo/bin"].join(delimiter));
});

test("a CLI installed into a folder already on PATH leaves the agent's PATH alone", async () => {
  const path = ["/home/alice/.cargo/bin", "/usr/bin"].join(delimiter);
  const h = harness({ onPath: false, installsTo: "/home/alice/.cargo/bin/syns", env: { PATH: path } });
  await h.start();
  assert.equal(h.syncs()[0].command, "/home/alice/.cargo/bin/syns");
  assert.equal(h.env.PATH, path);
});

test("with no CLI to be had the person is told once and runs end quietly", async () => {
  const h = harness({ onPath: false });
  await h.start();
  await h.end();
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0], /not installed/);
  assert.equal(h.syncs().length, 0);
});
