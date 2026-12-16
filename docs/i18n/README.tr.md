<p align="center">
  <a href="../../README.md">English</a> |
  <a href="README.zh-CN.md">简体中文</a> |
  <a href="README.zh-TW.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.pt-BR.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.el.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

<p align="center">
  <img src="../../frontend/assets/linger-icon.png" alt="Linger" width="80" height="80" />
</p>

<h1 align="center">Linger</h1>

<p align="center">
  <strong>Yapay zeka kodlama ajanları için açık kaynaklı yerel komuta merkezi.</strong><br/>
  Cursor, Claude Code, ChatGPT, Antigravity, Kiro ve Grok'u tek bir yerel gelen kutusunda birleştirin — telefonunuzdan yanıtlayın, oturumları istemciler arasında aktarın ve hızınızı kesmeyin.
</p>

<p align="center">
  <a href="https://linger.thinkerly.cn/">Web Sitesi</a> ·
  <a href="https://github.com/movebrickschi/linger/releases/tag/v0.3.22">İndir</a> ·
  <a href="#features">Öne Çıkan Özellikler</a> ·
  <a href="#how-it-works">Nasıl Çalışır</a> ·
  <a href="#getting-started">Hızlı Başlangıç</a>
</p>

---

<a id="features"></a>
## Öne Çıkan Özellikler

- **Cross-Client Session Handoff** — Transfer live sessions across 7+ clients (Cursor, ChatGPT, Claude Code, Antigravity, Kiro, Grok CLI & Bot) with automatic native transcript extraction, secret redaction, and adaptive file/inline delivery.
- **Mobile Companion & Self-Hosted E2EE Relay** — Reply from your phone over LAN Wi-Fi or your own end-to-end encrypted relay (`relay/`). ([relay/README.md](../../relay/README.md))
- **One Unified MCP Inbox** — Powered by `wait_for_user_input` over `127.0.0.1` loopback with standard MCP transports and local session history.
- **Unattended Autonomy & Cross-Client Workflows** — Set session goals, guardrails, smart auto-replies, and multi-agent workflows locally.
- **Rust + Tauri 2 Native Speed, 100% Local-First** — Linger stores its desktop history locally; phone pairing and handoff share session data with selected targets.

---

<a id="how-it-works"></a>
## Nasıl Çalışır

```json
{
  "tool": "wait_for_user_input",
  "arguments": {
    "message": "Finished the refactor and all 52 tests pass. Ready to deploy?"
  }
}
```

---

## Gereksinimler

- Node.js 20+ for the stdio bridge · A compatible MCP coding agent (no cloud account required).

---

<a id="getting-started"></a>
## Hızlı Başlangıç

[Linger 0.3.22 · Intel Mac (.dmg)](https://github.com/movebrickschi/linger/releases/download/v0.3.22/Linger-0.3.22-macOS-Intel.dmg)

Yükleyici yalnızca Intel Mac içindir. Bu sürümde Apple Silicon veya Windows paketi yoktur. Uygulama Developer ID ile imzalanmamış ve Apple tarafından noter onayı almamıştır; macOS uygulamayı engelleyebilir.

- **Download**: [GitHub Releases](https://github.com/movebrickschi/linger/releases/tag/v0.3.22) · [linger.thinkerly.cn](https://linger.thinkerly.cn/)
- **Run from source**:

[Node.js, Rust & Tauri prerequisites](../../README.md#run-from-source)

```sh
git clone https://github.com/movebrickschi/linger.git
cd linger
cargo install tauri-cli --version 2.11.4 --locked
node tools/prepare-frontend.cjs
cd src-tauri
cargo tauri dev
```

---

## Belgeler ve Lisans

- [English README](../../README.md) · [MIT License](../../LICENSE)

- [Optional relay](../../relay/README.md) · [Third-party notices](../../THIRD_PARTY_NOTICES.md)
