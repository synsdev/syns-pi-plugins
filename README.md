# syns-pi-plugins

A [Pi](https://pi.dev) package for the [Syns](https://syns.dev) multi-agent development platform.

## What it does

The package contains one extension with two lifecycle bindings:

| Pi event | Action |
|:--|:--|
| `session_start` | Installs `syns` if it is missing, then `syns pull --if-repo` |
| `agent_end` | `syns sync --if-repo` — brings in the repository head and publishes everything written in the folder — once no messages are queued |

It runs the commands a person would run and only maps the CLI's exit code to Pi:

| `syns` exits | `session_start` | `agent_end` |
|:--|:--|:--|
| `0`: synced, no changes, or not a Syns folder | in a Syns folder, one line naming `syns guide` goes to the model with the first prompt, hidden from you; elsewhere nothing | nothing |
| `4`: resolution required | the CLI's instruction is added to the first prompt, asking the agent to finish the resolution before new work, then the line naming `syns guide` | the CLI's instruction is queued as a follow-up, so the agent continues within the same run, unless you aborted it |
| anything else: a credential or permission failure, an unreachable server, a validation failure, attention required | a warning with the CLI's own line | a warning with the CLI's own line; the agent is not continued |

Nothing publishes past a moved head until the agent runs `syns resolution continue`. The extension continues the agent once per turn. If a run ends again in the same turn with the resolution unfinished, you get a warning instead, and your next prompt starts over.

## Install

```bash
pi install git:github.com/synsdev/syns-pi-plugins
```

On the next Pi startup or `/reload`, the extension installs the Syns CLI from `https://install.syns.dev/install.sh` when `syns` is missing (macOS and Linux) and runs it from where it landed. It finds `syns` on your `PATH`, else in `$SYNS_INSTALL_DIR/bin`, `$CARGO_HOME/bin` (or `~/.cargo/bin`), then `~/.local/bin`; found there, its folder is also put on the agent's `PATH`. Sign in once with `syns login`; the extension does not sign in for you.

Pi packages run with the user's full permissions. Review the extension before installing it.

## Provenance

Every publication records who published it. The extension sets `SYNS_INTEGRATION=pi`, `SYNS_RUN` (the session id) and `SYNS_TRIGGER` (`start` or `finish`) for its own runs. It also sets the same defaults, with `SYNS_TRIGGER=agent`, in the environment the agent's shell inherits, so a `syns resolution continue` the agent runs itself carries them too.

Each is only a default: a value you set in your environment before starting Pi always wins. `SYNS_TASK`, if you set it, is sent alongside.

## Requirements

- Syns CLI 0.3.0 or newer (`syns upgrade`).

## Behavior contract

- Outside a Syns repository both commands are silent successful no-ops.
- A successful pull or sync says nothing to you; in a Syns folder, the session start gives the model one hidden line naming `syns guide`, where the CLI has that command.
- Only a resolution continues the agent; every other failure is a warning (on stderr in print and JSON modes).
- Pull and sync run in Pi's current session working directory.
- `SYNS_PUSH_MESSAGE` is no longer read: `syns sync` takes no commit message.
- The package adds no tools, commands, skills or telemetry.

## Development

```bash
npm install
npm run check
npm test
```

## License

MIT. See [LICENSE](./LICENSE).
