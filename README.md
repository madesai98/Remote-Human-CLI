# Remote Human CLI

Remote Human CLI is a small local-network bridge between a terminal agent and a browser-based human reply UI.

Its main workflow is intentionally narrow:

1. The CLI receives an assistant message.
2. If the dashboard server is not running, the CLI starts it in the background.
3. The message appears in a local-network web UI.
4. A human replies in the browser.
5. The CLI prints that reply to stdout, followed by a built-in reminder telling the agent to call `remote-human-cli` again for its next assistant turn instead of finishing in the default chat interface.

## Features

- `remote-human-cli "message"` is the only public send-and-wait workflow.
- The CLI never sends a message without waiting for a paired human response.
- The dashboard binds to `0.0.0.0`, so other devices on the same local network can open it.
- Markdown is rendered as rich text, including headings, lists, code blocks, tables, blockquotes, and task lists.
- The dashboard transcript groups each assistant prompt with its single associated human reply.
- The dashboard can raise browser notifications for new assistant messages when notification permission is granted.
- Built-in help stays minimal for agents, with server-management commands hidden behind a debug flag.

## Install

```bash
npm install
npm link
```

After `npm link`, the `remote-human-cli` command is available on your machine.

## Usage

Send a normal assistant message and wait for a human reply:

```bash
remote-human-cli "I need confirmation before I continue. Which environment should I deploy to?"
```

Send multi-line Markdown through stdin:

```bash
Get-Content .\assistant-message.md -Raw | remote-human-cli --stdin
```

Read the assistant message from a file:

```bash
remote-human-cli --file ./assistant-message.md
```

Show the normal help text:

```bash
remote-human-cli help
```

Show the hidden debug tools:

```bash
remote-human-cli help --show-debug-tools
```

## Public Command Summary

```text
remote-human-cli [message]
remote-human-cli --stdin
remote-human-cli --file <path>
remote-human-cli help
remote-human-cli help --show-debug-tools
```

## Debug Tools

These commands exist for humans debugging the local dashboard process. They are intentionally omitted from the default help output.

```text
remote-human-cli status [--json]
remote-human-cli stop
```

## Environment Variables

- `REMOTE_HUMAN_PORT`: Override the default port. Default: `3217`
- `REMOTE_HUMAN_HOST`: Override the default server bind host. Default: `0.0.0.0`
- `REMOTE_HUMAN_HOME`: Override the state directory. Default: `~/.remote-human-cli`

## State Location

Conversation data is stored at:

- Windows: `%USERPROFILE%\\.remote-human-cli\\state.json`
- macOS/Linux: `~/.remote-human-cli/state.json`

## Notes

- The dashboard is intentionally LAN-accessible. Anyone who can reach your machine on the same network can open it unless you add your own network controls.
- Markdown is sanitized before rendering to avoid raw HTML injection in the browser.
- The web dashboard includes a clear-history control, but that reset flow is not part of the public CLI surface.
- Browser notifications follow secure-context rules. They work on `localhost`, but when you open the dashboard via a LAN IP address most browsers will require HTTPS before notifications can be enabled.
