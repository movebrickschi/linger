# Linger

> A persistent chat panel for AI agents. Keeps your assistant **lingering at your side** across many turns of conversation — same context, same todos, same live state.

![status: 0.1.0 alpha](https://img.shields.io/badge/status-0.1.0%20alpha-blue)

Linger collapses "N rounds of dialogue" into "1 long inference + N tool calls", so agents keep their working memory across turns.

## What it does

The current desktop is a **Tauri v2 app with a Rust MCP HTTP/SSE server** and exposes one tool:

```
wait_for_user_input(message, prompt?, title?) -> userText | __TIMEOUT_RENEW__...
```

When Cursor (or any MCP client) calls this tool, the desktop window shows `message` as an assistant bubble and **blocks until the user types and submits a reply**. The user's text becomes the tool's return value.

This collapses the normal "many short turns" chat model into "one long inference with tool-driven user inputs", which is the key trick that lets a long-running agent keep its full live state.

## Features

- **Development team configuration (source preview)**: versioned custom roles, multiple members per role, scoped member settings and reusable team templates. Model execution stays disabled pending isolation and client certification. See [usage and current limits](docs/ai-development-teams.md).

- **Cross-client workflows (source preview)**: compose ChatGPT desktop, Grok CLI and Claude Code steps, plus Antigravity text pipelines, with bounded review/repair, isolated Git snapshots, durable recovery and phone controls. See [setup, operation and validation limits](docs/cross-client-workflows.md). Real-client certification is reported separately; this change does not publish a release.

- **Dual MCP transports**: legacy SSE (`/sse`) **and** newer Streamable HTTP (`/mcp`) run side-by-side
- **Multi-session**: every MCP connection auto-binds to its own chat tab
- **Multi-window**: open any session in its own native window — great for two-monitor workflows
- **Per-session client badge**: shows the MCP client name + version (e.g. `Cursor · 0.49.5`) so you always know who's talking — click it to set your own custom label
- **Per-message pin / star** with an "only show pinned" filter, so you can keep the important answers easy to recall
- **Per-message inline notes**: jot a Markdown annotation next to any message; persists across restarts
- **Right-click context menus** on every session row and every message bubble for quick access to all the common ops
- **Sidebar grouping**: sessions are organized into Pinned + Today / Yesterday / Last 7 days / Last 30 days / Older buckets (collapses to a flat ranked list when you're searching)
- **Pin sessions to the top** of the list (📌) so the ones you care about don't get pushed down
- **Native desktop notifications** when an AI client is awaiting your reply and Linger isn't focused (configurable)
- **Global summon shortcut**: bring Linger to the front from any app — default `Ctrl/Cmd+Shift+L`, fully reconfigurable from Settings
- **Archive sessions** (and restore them) so the sidebar stays focused on what's active
- **Tag sessions** with free-form labels, filter the sidebar by clicking any chip, or type `#tag` in the search box
- **Multi-select + batch ops**: click "Select" in the sidebar header to toggle multi-select, then archive / restore / export / delete in bulk
- **Conversation forking**: branch a new session from any past message (the new session starts unbound, ready for a fresh MCP client to attach)
- **Theme switcher**: dark / light / system, with live OS theme tracking and a one-click cycle button in the status bar
- **Customizable keyboard shortcuts**: every menu accelerator is bindable from Settings
- Stable sessions via optional `?bind=<name>` URL param
- Heartbeat returns `__TIMEOUT_RENEW__` so AI clients can renew silently without losing context
- Local persistence: sessions and message history survive restarts. See [Storage](#storage).
- **Export sessions to Markdown** (single session or batch all)
- App menu (File / Edit / View / Window / Help) with native keyboard accelerators
- In-app **About** dialog with live MCP status
- Smart **sticky-scroll**: auto-follows the latest message only when you're at the bottom; a "↓ Latest" button pops up if you've scrolled away
- System tray, close-to-tray, single-instance lock
- Markdown rendering with syntax-highlighted code blocks (theme-aware)
- Live status bar showing MCP URL with one-click copy
- Settings UI for port/host/heartbeat/tray/theme/shortcuts behavior, hot-restartable
- Native installers and verified macOS packaging for manual updates
- Daily-rotating log file in `userData/logs/linger-YYYY-MM-DD.log` (Help → View Logs Folder opens it)
- Cross-platform: Windows / macOS / Linux

## Architecture

```
┌─────────────────────────────────────────────┐
│         Linger  (Tauri / Rust)             │
│                                            │
│  ┌──────────────────────────────────────┐  │
│  │  Renderer  (prebuilt Vue UI)        │  │ ◄── user types here
│  │   • Session tab list                 │  │
│  │   • Markdown chat view               │  │
│  │   • Input box                        │  │
│  └─────────────────▲────────────────────┘  │
│                    │ Tauri invoke          │
│  ┌─────────────────▼────────────────────┐  │
│  │  Main (Rust)                         │  │
│  │   • MCP HTTP/SSE server              │  │ ◄── Cursor connects here
│  │   • SessionManager (block / resolve) │  │
│  │   • SQLite persistence               │  │
│  │   • Tray + window lifecycle          │  │
│  └──────────────────────────────────────┘  │
└─────────────────────────────────────────────┘
                  ▲ MCP over HTTP/SSE
                  │
            ┌─────┴──────┐
            │   Cursor   │
            └────────────┘
```

## Quick start (current Tauri desktop)

This repository is the Linger 0.3.22 desktop edition, not Linger Standalone. The desktop shell is included as prebuilt assets; Monaco can be rebuilt from the lockfile. Production deployment settings and release credentials are not part of this repository.


Install **Node.js 20+ with npm**, **Rust stable** and your platform's [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/). On macOS, install Xcode Command Line Tools (`xcode-select --install`); on Windows, install the Visual Studio C++ build tools and WebView2. Linux needs the WebKitGTK and other development libraries listed in the prerequisites.

```bash
git clone <your-repository-url> linger
cd linger

# Install the Tauri CLI once per computer.
cargo install tauri-cli --version 2.11.4 --locked

# Optional: prepare/verify frontend resources before compiling Rust.
# The Cargo build script also runs this automatically.
node tools/prepare-frontend.cjs

# Start the desktop app (uses the native architecture by default).
cd src-tauri
cargo tauri dev

# Build the native installer/application bundle.
cargo tauri build
```

On an Intel Mac, the native target is `x86_64-apple-darwin`; you may explicitly use `cargo tauri dev --target x86_64-apple-darwin` or `cargo tauri build --target x86_64-apple-darwin`. Build installers on their target operating system.

For a signed macOS app with disposable build artifacts, run this from the repository root:

```sh
bash tools/package-macos-release.sh "$HOME/Downloads/linger-release"
```

Choose a new output directory. Tauri uses the configured macOS signing identity,
and the command verifies the signature before moving `linger.app` into the output
directory. It removes the temporary Cargo directory when it exits. For an update,
append `--match-app /path/to/installed/linger.app` to verify the new app against the
installed app's designated requirement. Packaging leaves the installation and
the running app untouched. If the packaging process is forcibly killed, the
printed temporary path identifies what to check once Cargo has stopped.

There is no root `package.json` or root `npm run build:mac` in this version. Monaco and its five web workers are generated from the pinned npm dependencies in `tools/frontend-runtime/package-lock.json`, preserving the filenames used by the existing prebuilt UI. No files need to be copied from another computer or recovered from an executable. The first preparation needs access to the npm registry; subsequent builds reuse verified assets without npm/network access. See [frontend runtime maintenance and verification](docs/frontend-runtime-build.md).

## Connecting Cursor

Linger exposes the same `wait_for_user_input` tool over **two transports** on the same port (default `7800`). Pick whichever your client prefers:

| Transport | URL | When to use |
|-----------|-----|-------------|
| **SSE (legacy)** | `http://127.0.0.1:7800/sse` | Cursor v0.49+, broad compatibility |
| **Streamable HTTP** | `http://127.0.0.1:7800/mcp` | Newer MCP clients, single-endpoint preference |

Add either (or both) to your Cursor `mcp.json`:

```json
{
  "mcpServers": {
    "linger": {
      "url": "http://127.0.0.1:7800/sse"
    }
  }
}
```

### Stable sessions across reconnects

Each MCP SSE connection gets a new internal id by default, which means closing and reopening Cursor would create a fresh chat tab. To pin a stable session, add a `bind` query param:

```json
{
  "mcpServers": {
    "linger-main": {
      "url": "http://127.0.0.1:7800/sse?bind=main"
    },
    "linger-scratch": {
      "url": "http://127.0.0.1:7800/sse?bind=scratch"
    }
  }
}
```

The first call with `bind=main` creates a tab; every subsequent reconnect with that same key reattaches to the same tab and keeps its full history.

## Verifying the install

After `cargo tauri dev`, with the app running, smoke-test both MCP transports from another terminal:

```bash
node scripts/test-mcp-client.mjs        # /sse  (legacy)
node scripts/test-mcp-streamable.mjs    # /mcp  (newer Streamable HTTP)
```

Expected output (SSE version):

```
→ connecting to http://127.0.0.1:7800/sse
  connected
→ tools: wait_for_user_input
→ calling wait_for_user_input (will block until user types in the desktop UI)...
```

You should see a chat bubble pop up in Linger with the test message. Type a reply, press **Ctrl+Enter** to send, and the script will print the user's text and exit. That's the full round-trip.

`GET /health` is also useful for diagnostics:

```bash
curl http://127.0.0.1:7800/health
# → { "status": "ok", "server": {...}, "transports": { "sse": 0, "streamableHttp": 0 } }
```

## How to use it (agent side)

Give your agent a rule like:

```
You MUST place your entire visible reply into the `message` parameter of
`wait_for_user_input`. At the end of every turn, ALWAYS call that tool.

If the tool returns a string starting with "__TIMEOUT_RENEW__", silently call
the tool again with the same arguments — it's a keep-alive signal.

Do not invent or pass any session id; Linger handles routing automatically
based on the MCP connection.
```

That's the entire contract.

## Switching an existing wait-loop setup to Linger

If you're already using a persistent MCP wait-loop rule and want to use
Linger, the project ships a ready-made Cursor rule and a tiny
installer:

```bash
# from the linger/ project root
node scripts/install-cursor-rule.mjs <path-to-your-cursor-workspace>

# or, scoped to the current shell's cwd:
cd /path/to/your/workspace
node /path/to/linger/scripts/install-cursor-rule.mjs

# preview only — don't write anything yet:
node scripts/install-cursor-rule.mjs --dry-run

# overwrite an existing rule:
node scripts/install-cursor-rule.mjs --force
```

The installer writes `examples/linger.mdc` into your workspace at
`.cursor/rules/linger.mdc`. The rule keeps the familiar persistent conversation
directive (mandatory loop, timeout-renew handling, subagent restriction, etc.)
and points the agent at the `linger` server.

You'll also want to add Linger to your Cursor `mcp.json`:

```json
{
  "mcpServers": {
    "linger": { "url": "http://127.0.0.1:7800/sse" }
  }
}
```

A richer multi-binding sample (including a pinned `?bind=main` session for
cross-restart stability) lives in [`examples/mcp.json`](examples/mcp.json).

> Heads-up: if a legacy wait-loop rule and Linger's rule are active at the same time,
> the assistant will receive conflicting "you must call X" instructions.
> Disable the other provider's rule before enabling Linger's rule, or
> rename one of the servers so the rule and the registered tool name match.

## Project layout

```
linger/
├── frontend/                     # prebuilt Vue UI and generated Monaco assets
├── src-tauri/
│   ├── Cargo.toml                # Rust desktop dependencies
│   ├── Cargo.lock
│   ├── build.rs                  # automatic frontend preparation + Tauri build
│   ├── tauri.conf.json
│   ├── icons/
│   ├── resources/
│   └── src/                      # desktop, MCP, platform adapters and mobile UI
├── tools/
│   ├── prepare-frontend.cjs      # generate locked Monaco runtime
│   ├── frontend-runtime/        # npm manifest, lockfile and runtime sources
│   └── package-macos-release.sh # stage and verify a signed macOS bundle
└── relay/                        # optional self-hosted relay
```

## Configuration

Use the in-app **Settings** dialog to configure Linger. Preferences are stored in `settings.json`. Some defaults:

| Key | Default | Notes |
|-----|---------|-------|
| `autoRenew` | on | Renew an agent wait automatically. |
| `waitMaxLifetimeMin` | 120 | Maximum age of a queued wait; 0 disables the limit. |
| `mobileSyncEnabled` | off | Enable the phone companion from Settings. |
| `mobileSyncPort` | 7802 | Local phone companion port. |

## Keyboard shortcuts

All of these are bindable from **Settings → Shortcuts**.

| Default | Action |
|---------|--------|
| `Ctrl/Cmd + Shift + L` | **Global summon** — bring Linger to the front from anywhere |
| `Ctrl/Cmd + K` | Focus the session search box |
| `Ctrl/Cmd + ,` | Open Settings |
| `Ctrl/Cmd + E` | Export current session as Markdown |
| `Ctrl/Cmd + Shift + E` | Export all sessions as Markdown |
| `Ctrl/Cmd + Shift + N` | Open current session in a new window |
| `Alt + ↑` | Previous session |
| `Alt + ↓` | Next session |
| `Ctrl/Cmd + Enter` (in input) | Send reply |
| `Esc` (in search box) | Clear and unfocus search |
| `Ctrl/Cmd + R` | Reload renderer |
| `Ctrl/Cmd + Shift + I` | Toggle DevTools |

## Updating

This Tauri build does not include an automatic updater. Use the native package
for your OS. On macOS, see [Quick start](#quick-start-current-tauri-desktop) for
staging a signed app and checking it against the installed app before updating.

## Storage

Tauri reads the `com.linger.app` application data directory (unless the OS
overrides its usual data location):

- **Windows**: `%APPDATA%\com.linger.app`
- **macOS**: `~/Library/Application Support/com.linger.app`
- **Linux**: `${XDG_DATA_HOME:-$HOME/.local/share}/com.linger.app`

The directory contains `sessions.json` (local session history), `settings.json`
(preferences), and any per-feature databases or other state. For a complete
backup, quit Linger before copying the entire directory and keep the backup
private. The previous application data directory is preserved when a
legacy profile is imported.

## Roadmap

Done in this release:

- [x] Search across all sessions (title + content, with snippet preview)
- [x] Export session to Markdown (single + batch)
- [x] Native installers for manual updates
- [x] Streamable-HTTP MCP transport (alongside SSE)
- [x] App menu + About dialog
- [x] **Customizable keyboard shortcuts** (Settings → Shortcuts)
- [x] **Theme switcher** (dark / light / system, with live OS tracking)
- [x] **Multi-window** (open any session in its own window)
- [x] **Per-session client badge** + user-overridable custom label
- [x] **Conversation forking** (branch from any past message)
- [x] **Per-message pin / star** + "only show pinned" filter
- [x] **Per-message inline notes** (Markdown-rendered)
- [x] **Right-click context menus** on sessions and messages
- [x] **Sidebar date bucketing** (Today / Yesterday / Last 7d / Last 30d / Older)
- [x] **Pin sessions to the top** with a dedicated Pinned section in the sidebar
- [x] **Native desktop notifications** on awaiting input
- [x] **Global OS-level summon shortcut** (`Ctrl/Cmd+Shift+L` by default)
- [x] **Archive sessions** + dedicated "Archived" section in the sidebar
- [x] **Tag system** with chip filtering and `#tag` search shorthand
- [x] **Multi-select & batch operations** (Archive / Restore / Export / Delete)
- [x] Sticky-scroll behavior
- [x] Daily log file rotation + Help → View Logs Folder
- [x] **Drop-in Cursor rule installer** (`scripts/install-cursor-rule.mjs`)
- [x] Custom rendered app icon

Still wishlist:

- [ ] Sub-sessions / nested threads inside one session (out of scope this round — `fork` already covers the "branch this conversation" use case; full thread tree would require redesigning the message list UI)
- [ ] Cloud sync of sessions across machines (out of scope — Linger is a single-machine MCP host today; would become a separate `linger-cloud` project)

## License

[MIT](LICENSE) for the Linger project. Bundled third-party assets retain their own [notices](THIRD_PARTY_NOTICES.md).
