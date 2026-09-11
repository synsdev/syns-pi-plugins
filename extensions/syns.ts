import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";

const DEFAULT_PUSH_MESSAGE = "pi session";
const COMMAND_TIMEOUT_MS = 120_000;
const LOGIN_TIMEOUT_MS = 3_600_000;

export interface SynsCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface SynsRuntime {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  exec(command: string, args: string[], options: { cwd: string; timeout: number }): Promise<SynsCommandResult>;
  warn(message: string): void;
}

function formatFailure(action: string, result: SynsCommandResult): string {
  const detail = result.stderr.trim() || result.stdout.trim();
  return detail ? `Syns ${action} failed: ${detail}` : `Syns ${action} failed with exit code ${result.code}.`;
}

function installedBinaries(runtime: SynsRuntime): string[] {
  const home = runtime.env.HOME ?? "";
  return [...new Set([
    runtime.env.SYNS_INSTALL_DIR ? join(runtime.env.SYNS_INSTALL_DIR, "bin", "syns") : "",
    runtime.env.CARGO_HOME ? join(runtime.env.CARGO_HOME, "bin", "syns") : "",
    home ? join(home, ".cargo", "bin", "syns") : "",
    home ? join(home, ".local", "bin", "syns") : "",
    "/usr/local/bin/syns",
    runtime.platform === "darwin" ? "/opt/homebrew/bin/syns" : "",
  ].filter(Boolean))];
}

export function createSynsExtension(runtime: SynsRuntime) {
  return function synsExtension(pi: ExtensionAPI): void {
    let executable = "syns";
    let ready = false;

    async function install(ctx: ExtensionContext): Promise<boolean> {
      if (runtime.platform === "win32") {
        runtime.warn("Syns CLI is not installed. Automatic installation currently supports macOS and Linux.");
        return false;
      }

      const result = await runtime.exec(
        "sh",
        ["-c", "curl -fsSL https://install.syns.dev/install.sh | sh"],
        { cwd: ctx.cwd, timeout: COMMAND_TIMEOUT_MS },
      );
      if (result.code !== 0) {
        runtime.warn(formatFailure("installation", result));
        return false;
      }

      for (const candidate of installedBinaries(runtime)) {
        const probe = await runtime.exec(candidate, ["--help"], { cwd: ctx.cwd, timeout: 10_000 });
        if (probe.code === 0) {
          executable = candidate;
          return true;
        }
      }
      runtime.warn("Syns installation completed, but the new binary could not be found.");
      return false;
    }

    async function authenticate(ctx: ExtensionContext): Promise<boolean> {
      const status = await runtime.exec(executable, ["whoami", "--json"], {
        cwd: ctx.cwd,
        timeout: COMMAND_TIMEOUT_MS,
      });
      if (status.code === 0) return true;

      if (!ctx.hasUI) {
        runtime.warn("Syns login is required. Run `syns login`, then restart or reload Pi.");
        return false;
      }

      const approved = await ctx.ui.confirm(
        "Sign in to Syns?",
        "Syns was installed but is not authenticated. Continue to browser login?",
      );
      if (!approved) {
        runtime.warn("Syns login was skipped; automatic pull and push are disabled for this session.");
        return false;
      }

      const login = await runtime.exec(executable, ["login"], { cwd: ctx.cwd, timeout: LOGIN_TIMEOUT_MS });
      if (login.code !== 0) {
        runtime.warn(formatFailure("login", login));
        return false;
      }
      return true;
    }

    async function setup(ctx: ExtensionContext): Promise<boolean> {
      const probe = await runtime.exec(executable, ["--help"], { cwd: ctx.cwd, timeout: 10_000 });
      if (probe.code !== 0 && !(await install(ctx))) return false;
      if (!(await authenticate(ctx))) return false;
      ready = true;
      return true;
    }

    async function run(action: "pull" | "push", ctx: ExtensionContext): Promise<void> {
      const args = action === "pull"
        ? ["pull", "--if-repo"]
        : ["push", "--if-repo", "-m", runtime.env.SYNS_PUSH_MESSAGE || DEFAULT_PUSH_MESSAGE];
      const result = await runtime.exec(executable, args, { cwd: ctx.cwd, timeout: COMMAND_TIMEOUT_MS });
      if (result.code !== 0) runtime.warn(formatFailure(action, result));
    }

    pi.on("session_start", async (_event, ctx) => {
      if (await setup(ctx)) await run("pull", ctx);
    });

    pi.on("agent_settled", async (_event, ctx) => {
      if (ready) await run("push", ctx);
    });
  };
}

export default function extension(pi: ExtensionAPI): void {
  createSynsExtension({
    env: process.env,
    platform: process.platform,
    exec: (command, args, options) => pi.exec(command, args, options),
    warn: (message) => console.error(`[syns] ${message}`),
  })(pi);
}
