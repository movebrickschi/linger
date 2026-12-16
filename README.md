<p align="center">
  <a href="README.md">English</a> |
  <a href="docs/i18n/README.zh-CN.md">简体中文</a> |
  <a href="docs/i18n/README.zh-TW.md">繁體中文</a> |
  <a href="docs/i18n/README.ko.md">한국어</a> |
  <a href="docs/i18n/README.de.md">Deutsch</a> |
  <a href="docs/i18n/README.es.md">Español</a> |
  <a href="docs/i18n/README.fr.md">Français</a> |
  <a href="docs/i18n/README.it.md">Italiano</a> |
  <a href="docs/i18n/README.da.md">Dansk</a> |
  <a href="docs/i18n/README.ja.md">日本語</a> |
  <a href="docs/i18n/README.pl.md">Polski</a> |
  <a href="docs/i18n/README.ru.md">Русский</a> |
  <a href="docs/i18n/README.bs.md">Bosanski</a> |
  <a href="docs/i18n/README.ar.md">العربية</a> |
  <a href="docs/i18n/README.no.md">Norsk</a> |
  <a href="docs/i18n/README.pt-BR.md">Português (Brasil)</a> |
  <a href="docs/i18n/README.th.md">ไทย</a> |
  <a href="docs/i18n/README.tr.md">Türkçe</a> |
  <a href="docs/i18n/README.uk.md">Українська</a> |
  <a href="docs/i18n/README.bn.md">বাংলা</a> |
  <a href="docs/i18n/README.el.md">Ελληνικά</a> |
  <a href="docs/i18n/README.vi.md">Tiếng Việt</a>
</p>

<p align="center">
  <img src="frontend/assets/linger-icon.png" alt="Linger" width="80" height="80" />
</p>

<h1 align="center">Linger</h1>

<p align="center">
  <strong>The open-source command center for AI coding agents.</strong><br/>
  Bring Cursor, Claude Code, ChatGPT, Antigravity, Kiro, and Grok into one local-first inbox. Reply from your phone and hand off sessions between supported clients.
</p>

<p align="center">
  <a href="https://linger.thinkerly.cn/">Website</a> ·
  <a href="https://github.com/movebrickschi/linger/releases/latest">Download</a> ·
  <a href="#signature-features">Signature Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#getting-started">Getting started</a>
</p>

---

AI coding agents are fast — until they stop to ask a question while you're away from your desk, hit a quota wall mid-refactor, or scatter your work across five different apps.

**Linger gives you one desktop inbox.** With a paired phone, you can reply remotely. For supported clients, you can transfer conversation context or configure session automation. Availability depends on the client and its connection mode.

---

## Signature Features

### 1. Cross-Client Session Handoff — *Never Lose Momentum Again*
Hit a rate limit in ChatGPT? Want Claude Code or Antigravity to finish a refactor started in Cursor?
- **Handoff targets, depending on setup**: Cursor, ChatGPT (Desktop & Silent), Claude Code, Antigravity, Kiro (CLI & IDE), Grok CLI, and Grok Bot.
- **Native transcript extraction & redaction**: Automatically reads the source client's native history, filters known boilerplate and sensitive patterns, and archives a Markdown snapshot on disk. Review the handoff preview before transferring private content.
- **Adaptive delivery**: Uses zero-copy file references when the target client can read the archive directory, or automatically switches to chunked inline delivery when it cannot.
- **Desktop and mobile controls**: Start and monitor handoffs from either desktop or phone (`⋯ → 转移恢复`).

### 2. Mobile Companion & Self-Hosted E2EE Relay — *Ship from Your Pocket*
Walk away from your laptop without stalling your agents.
- **Instant LAN access**: Open Linger on your phone over local Wi-Fi to read formatted replies, inspect diffs, and send follow-ups.
- **Self-hosted remote relay**: Deploy the lightweight Node.js relay (`relay/`) on your own server for end-to-end encrypted access from anywhere. See [relay/README.md](relay/README.md).

### 3. One Unified Inbox for Every MCP Agent
- **Single standard primitive**: Powered by the MCP tool `wait_for_user_input` over a local `127.0.0.1` loopback bridge.
- **Standard MCP setup**: A client with compatible MCP transport can connect without modifying editor binaries.
- **Persistent local transcripts**: Linger saves session history locally. A pending tool call may need to reconnect after a client restart.

### 4. Unattended Autonomy & Cross-Client Workflows
- **Session-level autonomy**: Define goals, guardrails, and smart auto-replies to control when a session can continue without a manual reply.
- **Multi-agent workflows**: Chain tasks across different clients (e.g., draft in one agent, review and verify in another) with full local audit trails.

### 5. Native Rust + Tauri 2, Local-First
- The desktop app keeps its local session history and handoff archives on disk. Pairing a phone syncs session data; a handoff sends the selected context to the target client. The optional relay is not required for local MCP use.

---

## How it works

Linger connects to coding agents through a single MCP tool — `wait_for_user_input`:

```json
{
  "tool": "wait_for_user_input",
  "arguments": {
    "message": "Finished the refactor and all 52 tests pass. Ready to deploy?"
  }
}
```

1. **The agent pauses** and calls `wait_for_user_input` through MCP.
2. **Linger** receives it on the local MCP server, directly over HTTP/SSE or via the stdio bridge for clients that use it.
3. **You reply** in the desktop app or on a paired phone, and the response goes back to the waiting agent.

---

## Getting started

### Download the desktop app

[**Download Linger 0.3.22 for Intel Mac (.dmg)**](https://github.com/movebrickschi/linger/releases/download/v0.3.22/Linger-0.3.22-macOS-Intel.dmg) · [Release notes and SHA-256 checksum](https://github.com/movebrickschi/linger/releases/tag/v0.3.22)

This is the **Linger desktop edition**, not Linger Standalone. This release has no Apple Silicon or Windows installer. The Intel build is not Developer ID signed or notarized, so macOS may block it. Back up your Linger data before replacing an existing installation: this edition uses the same app identifier and data directory. The download does not change the automatic updater.

### Connect an MCP client

1. Open **Linger** and copy the MCP endpoint shown in the app. The default Streamable HTTP endpoint is `http://127.0.0.1:7800/mcp`; legacy SSE is at `http://127.0.0.1:7800/sse`.
2. Add the URL to your agent's MCP server configuration using the transport it supports. For example, for a client that uses `mcpServers` with a URL:

   ```json
   {
     "mcpServers": {
       "linger": {
         "url": "http://127.0.0.1:7800/mcp"
       }
     }
   }
   ```

3. Ask the agent to call `wait_for_user_input`, then select the session and reply in Linger.

Keep the MCP endpoint on loopback for local use. For remote phone access, use the optional relay instructions instead of exposing the MCP port.

### Run from source

Install **Node.js 20+ with npm**, **Rust stable**, and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/movebrickschi/linger.git
cd linger
cargo install tauri-cli --version 2.11.4 --locked
node tools/prepare-frontend.cjs
cd src-tauri
cargo tauri dev
```

To build the app bundle on macOS without signing, run `cargo tauri build --ci --no-sign --bundles app -- --locked` from `src-tauri`. This builds for your Mac's native architecture; it does not create a signed or notarized installer. Production deployment settings and release credentials are not in this repository.

---

## Documentation

- [Self-hosted relay](relay/README.md): optional remote mobile access and local relay verification.

---

## Contributing

Issues and pull requests are welcome. Fork the repository and open a pull request against `main`.

## License

Linger is released under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for bundled third-party notices.
