import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Syns for Pi: `syns pull` when a session starts and `syns sync` when an agent
// run ends — the commands a person runs. The extension maps their exit code to
// Pi and nothing more:
// - 0 (synced, no changes, not a Syns folder) says nothing;
// - 4 (resolution required) continues the agent with the CLI's own output,
//   once per turn: asked again in the same turn, it tells the person instead;
// - anything else is shown to the person and does not continue the agent.
// SYNS_INTEGRATION, SYNS_RUN and SYNS_TRIGGER default to `pi`, the session and
// `start`/`finish` — and to `agent` in the agent's own shell — wherever the
// person has not set them.

const INTEGRATION = "pi";
const RESOLUTION_REQUIRED = 4;
const INSTALL_COMMAND = "curl -fsSL https://install.syns.dev/install.sh | sh";
const PROVENANCE = ["SYNS_INTEGRATION", "SYNS_RUN", "SYNS_TRIGGER"] as const;

export interface SynsResult {
  code: number;
  output: string;
}

export interface SynsRuntime {
  /** The process environment: the agent's own shell inherits what is set here. */
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  run(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }): Promise<SynsResult>;
  exists(path: string): boolean;
  warn(message: string): void;
}

function wasAborted(messages: unknown[], ctx: ExtensionContext): boolean {
  if (ctx.signal?.aborted) return true;
  const last = messages.at(-1) as { stopReason?: unknown } | undefined;
  return last?.stopReason === "aborted";
}

export function createSynsExtension(runtime: SynsRuntime) {
  return function synsExtension(pi: ExtensionAPI): void {
    const personal = Object.fromEntries(PROVENANCE.map((name) => [name, runtime.env[name]]));
    let syns: string | null = null;
    let pendingAtStart: string | null = null;
    let continuedThisTurn = false;

    const provenance = (ctx: ExtensionContext, trigger: string) => ({
      SYNS_INTEGRATION: personal.SYNS_INTEGRATION || INTEGRATION,
      SYNS_RUN: personal.SYNS_RUN || ctx.sessionManager.getSessionId(),
      SYNS_TRIGGER: personal.SYNS_TRIGGER || trigger,
    });

    const run = (ctx: ExtensionContext, verb: "pull" | "sync", trigger: string) =>
      runtime.run(syns!, [verb, "--if-repo"], { cwd: ctx.cwd, env: { ...runtime.env, ...provenance(ctx, trigger) } });

    function report(ctx: ExtensionContext, output: string): void {
      const message = `Syns: ${output}`;
      if (ctx.hasUI) ctx.ui.notify(message, "warning");
      else runtime.warn(message);
    }

    function installed(): string | null {
      const home = runtime.env.HOME ?? "";
      const candidates = [
        runtime.env.SYNS_INSTALL_DIR ? join(runtime.env.SYNS_INSTALL_DIR, "bin", "syns") : "",
        home ? join(home, ".cargo", "bin", "syns") : "",
        home ? join(home, ".local", "bin", "syns") : "",
      ];
      return candidates.find((candidate) => candidate && runtime.exists(candidate)) ?? null;
    }

    async function locate(ctx: ExtensionContext): Promise<string | null> {
      if ((await runtime.run("syns", ["--help"], { cwd: ctx.cwd, env: runtime.env })).code === 0) return "syns";
      const found = installed();
      if (found || runtime.platform === "win32") return found;
      await runtime.run("sh", ["-c", INSTALL_COMMAND], { cwd: ctx.cwd, env: runtime.env });
      return installed();
    }

    pi.on("session_start", async (_event, ctx) => {
      pendingAtStart = null;
      syns = syns ?? (await locate(ctx));
      if (!syns) {
        report(ctx, "the Syns CLI is not installed and could not be installed; see https://syns.dev.");
        return;
      }
      Object.assign(runtime.env, provenance(ctx, "agent"));
      const { code, output } = await run(ctx, "pull", "start");
      if (code === 0) return;
      if (code === RESOLUTION_REQUIRED) {
        pendingAtStart = `A Syns resolution is pending in this folder. Finish it before new work.\n\n${output}`;
        return;
      }
      report(ctx, output);
    });

    // Pi emits before_agent_start for a prompt the person sent, not for a queued follow-up,
    // so it marks the start of a turn.
    pi.on("before_agent_start", async () => {
      continuedThisTurn = false;
      if (!pendingAtStart) return;
      const content = pendingAtStart;
      pendingAtStart = null;
      return { message: { customType: "syns-resolution", content, display: true } };
    });

    pi.on("agent_end", async (event, ctx) => {
      if (!syns || ctx.hasPendingMessages()) return;
      const { code, output } = await run(ctx, "sync", "finish");
      if (code === 0) return;
      if (code === RESOLUTION_REQUIRED && !wasAborted(event.messages, ctx)) {
        if (continuedThisTurn) {
          report(ctx, `a resolution is still pending after the agent was asked once this turn.\n\n${output}`);
          return;
        }
        continuedThisTurn = true;
        pi.sendUserMessage(output, { deliverAs: "followUp" });
        return;
      }
      report(ctx, output);
    });
  };
}

function runCommand(command: string, args: string[], { cwd, env }: { cwd: string; env: NodeJS.ProcessEnv }): Promise<SynsResult> {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", (error: NodeJS.ErrnoException) => {
      resolve({ code: error.code === "ENOENT" ? 127 : 1, output: `${output}${error.message}`.trim() });
    });
    child.on("close", (code) => resolve({ code: code ?? 1, output: output.trim() }));
  });
}

export default function extension(pi: ExtensionAPI): void {
  createSynsExtension({
    env: process.env,
    platform: process.platform,
    run: runCommand,
    exists: existsSync,
    warn: (message) => console.error(message),
  })(pi);
}
