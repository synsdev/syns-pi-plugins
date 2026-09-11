# syns-pi-plugins

A [Pi](https://pi.dev) package for the [Syns](https://syns.dev) multi-agent development platform.

## What it does

The package contains one extension and two lifecycle bindings:

| Pi event | Action |
|:--|:--|
| `session_start` | `syns pull --if-repo` |
| `agent_settled` | `syns push --if-repo -m "<message>"` |

`agent_settled` runs after retries, automatic compaction retries, and queued continuations have finished. A user request therefore produces at most one Syns push. An empty working tree produces no commit.

A Pi resource reload does not pull again. New, resumed, and forked sessions do.

## Install

```bash
pi install git:github.com/synsdev/syns-pi-plugins
```

On the next Pi startup or `/reload`, the extension:

1. installs the Syns CLI from `https://install.syns.dev/install.sh` when `syns` is missing (macOS and Linux),
2. verifies the newly installed binary by its absolute `~/.cargo/bin/syns` path so it works immediately without restarting the shell,
3. checks `syns whoami`, and, when needed, asks before starting `syns login`, which opens the browser and waits for device authorization,
4. pulls the current repository, then enables the end-of-run push hook.

Login is prompted only in interactive Pi or RPC mode. In print/JSON modes the extension explains that `syns login` is required instead of starting an interaction that cannot be answered.

Pi packages run with the user's full permissions. Review the extension before installing it.

## Configuration

Set `SYNS_PUSH_MESSAGE` to change the commit message. The default is `pi session`.

```bash
export SYNS_PUSH_MESSAGE="pi coding session"
```

## Behavior contract

- Outside a Syns repository, both commands are silent successful no-ops through `--if-repo`.
- Pull and push run in Pi's current session working directory.
- A Syns command failure is written to stderr but does not block or fail the Pi agent run.
- If installation or authentication does not complete, the extension does not push at the end of that session.
- Automatic CLI installation currently supports macOS and Linux; Windows users must install `syns` separately.
- The package adds no tools, commands, skills, plan sharing, telemetry, or shared adapter layer.

## Development

```bash
npm install
npm run check
npm test
```

## License

MIT. See [LICENSE](./LICENSE).
