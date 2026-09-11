import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const DEFAULT_PUSH_MESSAGE = "pi session";
const COMMAND_TIMEOUT_MS = 120_000;

export interface SynsCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface SynsRuntime {
  env: NodeJS.ProcessEnv;
  exec(command: string, args: string[], options: { cwd: string; timeout: number }): Promise<SynsCommandResult>;
  warn(message: string): void;
}

function formatFailure(action: "pull" | "push", result: SynsCommandResult): string {
  const detail = result.stderr.trim() || result.stdout.trim();
  return detail ? `Syns ${action} failed: ${detail}` : `Syns ${action} failed with exit code ${result.code}.`;
}

export function createSynsExtension(runtime: SynsRuntime) {
  return function synsExtension(pi: ExtensionAPI): void {
    async function run(action: "pull" | "push", ctx: ExtensionContext): Promise<void> {
      const args = action === "pull"
        ? ["pull", "--if-repo"]
        : ["push", "--if-repo", "-m", runtime.env.SYNS_PUSH_MESSAGE || DEFAULT_PUSH_MESSAGE];
      const result = await runtime.exec("syns", args, { cwd: ctx.cwd, timeout: COMMAND_TIMEOUT_MS });
      if (result.code !== 0) runtime.warn(formatFailure(action, result));
    }

    pi.on("session_start", async (event, ctx) => {
      if (event.reason === "reload") return;
      await run("pull", ctx);
    });

    pi.on("agent_settled", async (_event, ctx) => {
      await run("push", ctx);
    });
  };
}

export default function extension(pi: ExtensionAPI): void {
  createSynsExtension({
    env: process.env,
    exec: (command, args, options) => pi.exec(command, args, options),
    warn: (message) => console.error(`[syns] ${message}`),
  })(pi);
}
