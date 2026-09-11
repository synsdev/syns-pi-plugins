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

## Requirements

Install the Syns CLI first:

```bash
curl -fsSL https://install.syns.dev/install.sh | sh
```

The extension deliberately does not contain a second installer implementation. It invokes `syns` directly and leaves installation and updates to the Syns CLI distribution.

## Install

Until the repository is published, install a local checkout:

```bash
pi install /absolute/path/to/syns-pi-plugins
```

After publication:

```bash
pi install git:github.com/synsdev/syns-pi-plugins
```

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
- The package adds no tools, commands, skills, plan sharing, telemetry, or shared adapter layer.

## Development

```bash
npm install
npm run check
npm test
```

## License

MIT. See [LICENSE](./LICENSE).
