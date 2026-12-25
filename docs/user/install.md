# Install Context Agent

Context Agent is an unofficial fork based on the T3 Code source code. It runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Context Agent on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Context Agent first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `ca-desktop` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/CreeJee/context-generactive-t3code/main/scripts/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/CreeJee/context-generactive-t3code/main/scripts/install.ps1 | iex
```

Run the installer at a terminal and it also sets Context Agent up as a background service that starts at login, waits for the server, and opens it in your browser. Piped or non-interactive runs only install the command.

Set `T3CODE_CHANNEL=nightly` for nightly builds or `T3CODE_VERSION=<ver>` to pin a version.

| Task                          | Command                                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Start server and open web app | `ca-desktop` (or `ca-desktop ./my-project`)                                                                                  |
| Start server without browser  | `ca-desktop serve`                                                                                                           |
| Set up remote access          | `ca-desktop up` ([Remote access](./remote-access.md))                                                                        |
| Run in the background         | `ca-desktop service install` — the installer already does this at a terminal ([Background service](./background-service.md)) |
| Update                        | `ca-desktop update`                                                                                                          |
| Reclaim database space        | `ca-desktop doctor` ([Details](./background-service.md#reclaim-database-space))                                              |
| Uninstall                     | `ca-desktop uninstall`                                                                                                       |

If `ca-desktop` reports a server is already running, connect with `ca-desktop pair` or pass a separate `--base-dir`. Run `ca-desktop --help` for all commands.

### Intel Macs

There is no standalone `ca-desktop` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/CreeJee/context-generactive-t3code/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/CreeJee/context-generactive-t3code
cd context-generactive-t3code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Download from [GitHub Releases](https://github.com/CreeJee/context-generactive-t3code/releases). The package managers that carry T3 Code install the official app, not this fork.

- **Debian / Ubuntu**: `sudo apt install ./Context-Agent-*.deb`. `.deb` self-updates with a password prompt.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Context-Agent-*.AppImage && ./Context-Agent-*.AppImage`, x86_64 and ARM64). Extracted copies cannot update themselves; if you already extracted the app, point your shortcut to the original AppImage or install the `.deb` on Ubuntu or Debian.

### The `ca-desktop` command

The desktop app bundles `ca-desktop` and sets it up on first launch (manage anytime under **Settings → About → ca-desktop command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `ca-desktop app` (or `ca-desktop app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Context Agent manages its own server runtime inside WSL automatically. With **WSL only** on, the `ca-desktop` command installs inside that distro, where it uses the same server and data as the app.

## Mobile app

On Android, download `Context-Agent-<version>-android.apk` from the [latest release](https://github.com/CreeJee/context-generactive-t3code/releases/latest) and open it (a QR code is also in **Settings → About → Mobile app**). The app connects to a server on another machine via [remote access](./remote-access.md).

- There is no iPhone app. On an iPhone or iPad, open a [pairing link](./remote-access.md#pair-over-a-lan-or-private-network) in the browser.
- The App Store and Google Play carry T3 Code's own app, not this fork's.
- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when Context Agent can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → Show more**.                                                                | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Context Agent's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 ca-desktop serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Context Agent works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Context Agent](./updating.md): keep apps, servers, and providers up to date.
