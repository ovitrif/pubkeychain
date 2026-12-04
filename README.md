# pubkeychain (`pkc`)

<p align="center"><img src="assets/hero.webp" alt="Pubkeychain in mini mode: the entry list, an entry with its live one-time code, and the Agents page" width="412"></p>

An open-source password manager for humans and AI agents, synced over [Pubky](https://pubky.org) or kept strictly offline. More at [ovitrif.com/apps/pubkeychain](https://ovitrif.com/apps/pubkeychain/).

- **KeePass native.** The vault is a plain KDBX 4 file (Argon2id). Open it in KeePassXC, KeeWeb or Strongbox, or import an existing `.kdbx` (KDBX 3.1 and 4, password and/or keyfile).
- **Synced over Pubky.** The encrypted vault lives under your identity's private `/priv` space on a homeserver (`production` by default). Every change syncs, and an unlocked vault also syncs once a minute, so edits made offline go out once you're back online. Devices merge edits per entry: the newest edit wins and the other goes into the entry's history, where the app shows what each edit changed and restores any version.
- **Agents use secrets without seeing them.** An agent asks `pkc` to run a command, make an HTTP call or produce a TOTP code. `pkc` injects the secret and redacts it from everything the agent sees.
- **Your key, or your Ring.** `pkc` can create an identity and give you a 12-word recovery phrase that restores in Pubky Ring. Or it can sign in with Pubky Ring by QR code, so the machine gets a scoped session and never holds your secret key.

## Install

```sh
curl -fsSL https://github.com/ovitrif/pubkeychain/releases/latest/download/install.sh | sh
```

Pin a release or choose the install directory:

```sh
curl -fsSL https://github.com/ovitrif/pubkeychain/releases/latest/download/install.sh | \
  PKC_INSTALL_TAG=vX.Y.Z PKC_INSTALL_DIR="$HOME/.local/bin" sh
```

`install.sh` verifies checksums against `SHA256SUMS.txt`, installs or updates the `pkc` CLI and (on macOS) `Pubkeychain.app` in `/Applications`, and clears Gatekeeper quarantine — recommended on macOS, since release builds aren't Apple-notarized.

Or build from source:

```sh
git clone https://github.com/ovitrif/pubkeychain && cd pubkeychain
pnpm -C ui install && pnpm -C ui build    # the web UI that pkc web embeds
cargo install --path . --locked
pkc setup                                 # interactive tutorial, or use the app below
```

`pkc setup` walks through the homeserver, identity (new, recovery phrase, recovery file or Pubky Ring QR), an optional invite code, an import of an existing vault, the master password and the agent settings.

For scripts and headless machines, use `pkc init`:

```sh
pkc init --invite <code> --password-file ~/.pkc-pass            # new identity on production
pkc init --phrase-stdin --password-stdin < answers               # restore an existing identity
pkc init --import ~/old.kdbx --keyfile ~/old.keyx                 # bring a KeePass vault
pkc init --offline                                                # local only, no Pubky
```

Homeservers: `--homeserver production` (default), `staging`, `testnet` or a raw homeserver public key. You can change it later with `pkc config set homeserver …`.

## Web and desktop app

The same app runs in a browser tab and as a desktop app. It covers setup (new identity, recovery phrase, Pubky Ring QR, KeePass import), browsing and search, multi-vault switching and creation, entries with copy (30 s hash-checked clipboard auto-clear), reveal, live TOTP, custom fields and attachments, edit history diff and restore, Trash (restore and permanent delete), agent policies, the password generator, sync, offline-to-homeserver Connect, Change Master Password, settings, and the agent audit log with CLI and MCP snippets.

```sh
pkc web                 # opens a single-use http://127.0.0.1:<port>/#code=… link
pkc web --port 8787 --no-open
```

`pkc web` only listens on 127.0.0.1. On first load the page exchanges the single-use `#code=` fragment once for an `HttpOnly; SameSite=Strict` session cookie (scoped to `/api`) and burns the code immediately so shell history, process lists and browser history cannot replay it; API requests also verify loopback `Host`/`Origin` and `X-Pkc-Request: 1`, and the vault still needs the master password. Unlocking in the tab also serves agents (`pkc run`, `pkc http`, `pkc mcp`) until you lock it or stop `pkc web`; pass `--no-agent` to keep agents out.

The desktop app (Tauri) is the same UI with no server. On macOS, `packaging/macos/dmg.sh` bundles the `pkc` CLI inside `Pubkeychain.app/Contents/MacOS/pkc` (installable to your `PATH` from **Settings → Agents → Install pkc**); on Linux, the Docker build and GitHub Release publish `.deb`/`.AppImage` alongside a standalone `pkc` binary. Build and install it:

```sh
pnpm -C ui install
cargo build --release --bin pkc
pnpm -C ui exec tauri build --bundles app              # macOS: target/release/bundle/macos/Pubkeychain.app
packaging/macos/dmg.sh                                 # bundles pkc + packs .dmg in target/release/bundle/dmg/
cp -R target/release/bundle/macos/Pubkeychain.app /Applications/
docker build -f packaging/linux/Dockerfile -o target/linux .   # Linux: .deb, .AppImage, and pkc
```

Tagging `v*` triggers `.github/workflows/release.yml` to build and publish `install.sh`, macOS `.dmg`, Linux `.deb`/`.AppImage`, `pkc` archives (with `Pubkeychain.app` on macOS) and `SHA256SUMS.txt` on GitHub Releases. Homebrew formula and cask templates live in `packaging/homebrew/`.

Builds are unsigned. On macOS, the first launch needs right-click → Open, or `xattr -dr com.apple.quarantine /Applications/Pubkeychain.app` for a copied build.

Unlocking in the app serves agents for as long as it stays unlocked. Closing the window keeps it in the menu bar, and agents keep working. Click the menu bar icon for the vault in mini mode; right-click it for Open, Generate password, Lock vault (or Unlock when locked) and Quit. On a Mac with Touch ID, tick "Unlock with Touch ID next time" when you unlock (or turn it on in Settings, off by default); the master password always works too. Because unsigned macOS builds cannot use Keychain access-control entitlements, Touch ID is enforced by the app before reading the macOS Keychain item (it is disabled under the file secret backend). Quitting locks the vault and stops the agents the app serves; for agents that must stay on, run `pkc unlock --ttl never` instead (see [Headless bots](#headless-bots-linux-server-ci-always-on-agents)). Press `F` to switch between mini and full size. Settings (`⌘,`, or `Ctrl+,` on Windows and Linux) has Appearance: Auto follows the system light or dark mode, or pick Light or Dark. To run the app against a separate profile, pass `--pkc-home=DIR` (and `--secret-backend=file`).

## Everyday use

```sh
pkc unlock --ttl 8h                       # start the agent; it locks after 8h idle
pkc add Dev/GitHub -u ovi --url https://github.com --generate 32
pkc add Dev/OpenAI --secret-field api_key=sk-... --hosts api.openai.com
pkc add Dev/AWS --otp otpauth://totp/...  # TOTP
pkc attach Dev/Deploy ~/.ssh/deploy_key   # files
pkc ls; pkc show Dev/GitHub               # metadata only
pkc get Dev/GitHub --reveal               # prints the secret after asking for the master password
pkc sync                                  # automatic after each change; this forces it
pkc passwd                                # change the master password
pkc vault new work; pkc vault list        # multiple vaults under one identity (`work:Group/Title`)
pkc lock
```

References look like `Group/Title` (the password), `Group/Title#username`, `Group/Title#api_key` (a custom field), `Group/Title#totp` or `Group/Title#attachment:deploy_key`.

## Agents

Agents never call `pkc get`. They use the four brokered operations below. Each one needs the agent unlocked (`pkc unlock`), checks the entry's policy, writes the request to `~/.config/pkc/audit.log` and redacts the secret from the output. Redaction covers the raw value and its base64, URL-safe base64, URL-encoded, hex and JSON-escaped forms, including values split across output chunks.

```sh
# Environment variable
pkc run -e GITHUB_TOKEN=Dev/GitHub#token -- gh api user

# Argument placeholder
pkc run -- psql "postgres://app:{{Db/Prod}}@db.internal/app"

# Standard input
pkc run --stdin Dev/Docker -- docker login -u ovi --password-stdin

# HTTPS with a header; the response is redacted
pkc http https://api.openai.com/v1/models -H "Authorization: Bearer {{Dev/OpenAI#api_key}}"

# A one-time code for a login form
pkc totp Dev/AWS
```

### MCP (optional, for agents without a shell)

`pkc mcp` is a stdio MCP server with the tools `pkc_list`, `pkc_run`, `pkc_http`, `pkc_totp`, `pkc_create` and `pkc_status`.

Cursor (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "pkc": { "command": "pkc", "args": ["mcp"] } } }
```

Claude Code:

```sh
claude mcp add pkc -- pkc mcp
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.pkc]
command = "pkc"
args = ["mcp"]
```

Then ask the agent, for example: *"use pkc to call the GitHub API as me and list my open PRs"*. The agent calls `pkc_list` to find `Dev/GitHub`, then `pkc_http` with `{{Dev/GitHub#token}}`. It gets the JSON back but never sees the token. `pkc_create` lets an agent store a secret it generated, such as a fresh database password, without echoing it.

### Browser logins (Playwright and similar)

Hand the secret to the automation process, not to the agent:

```sh
pkc run -e USER=Sites/Shop#username -e PASS=Sites/Shop -- node login.mjs
```

```js
// login.mjs
await page.fill('#email', process.env.USER);
await page.fill('#password', process.env.PASS);
```

### Headless bots (Linux server, CI, always-on agents)

```sh
pkc init --phrase-stdin --password-file /etc/pkc/pass < /etc/pkc/phrase   # once
pkc unlock --remember --password-file /etc/pkc/pass --ttl never            # always-on agent
```

`--ttl never` keeps the agent unlocked until `pkc lock`; the default locks it after 8 hours idle. The agent runs on its own, so it keeps serving after you quit the desktop app; the app's Quit only stops the agent the app itself hosts.

As a systemd unit:

```ini
[Service]
ExecStart=/usr/local/bin/pkc unlock --foreground --ttl never --password-file /etc/pkc/pass
User=bot
Restart=always
```

On Linux, machine secrets (identity key, session, a remembered master password) are owner-only files in `~/.config/pkc/secrets/`. On macOS they go to the Keychain. Switch with `pkc secret-backend file|keychain`.

## Policies

Set per entry with `pkc add` flags (stored as KeePass custom fields, so they sync and survive KeePassXC):

| Flag | Field | Effect |
| --- | --- | --- |
| `--cmds gh,git` | `pkc.cmds` | Only these programs can receive the secret via `pkc run` |
| `--hosts api.github.com,*.github.com` | `pkc.hosts` | Only these hosts can receive it via `pkc http` |
| `--revealable` | `pkc.reveal` | `pkc get` prints it without the master password |

An entry with a URL and no `pkc.hosts` only goes to its URL's host via `pkc http`. To allow any host, run `pkc config set bind_to_entry_host false`. An entry with neither a URL nor `pkc.hosts` can go to any host, so set `--hosts` on API tokens. Plain HTTP is refused except to localhost.

## Security model

- The vault is encrypted at rest (KDBX 4, AES-256 or ChaCha20, Argon2id at 64 MiB). The homeserver stores only ciphertext, in `/priv`, which needs your session to read. Stored recovery phrases are sealed in KDBX 4 under your master password too, so they are never kept in plaintext on disk.
- The agent daemon listens on a Unix socket in `~/.config/pkc` (mode 0600) and rejects connections from other users. It holds the decrypted vault in memory until it is locked or the TTL expires.
- Brokered `pkc run` and `pkc http` execute inside the daemon: raw secret values never cross `agent.sock` to the calling process, child commands run with a minimal cleared environment, system directories first in `PATH`, and a blocklist on loader/hook/proxy/CA env vars (`PATH`, `DYLD_*`, `LD_*`, `GIT_*`, `HTTPS_PROXY`, `SSL_CERT_FILE`, `NODE_OPTIONS`, etc.), `pkc http` disables HTTP redirects so secrets cannot be bounced to another host, and `pkc_create` only creates new entries without policy overrides. Changing `pkc.*` policy fields, an existing entry's URL, or existing secrets requires the master password. `pkc run` buffers piped stdio (non-interactive).
- **Same-user trust boundary.** Running an agent under the same OS user account means it shares `HOME` dotfiles (`~/.gitconfig`, `~/.config/gh/config.yml`), user-writable tool directories (such as `/opt/homebrew/bin` on macOS), and same-user process inspection; programs with built-in config/exec flags (such as `git -c`) also execute arbitrary commands. `--cmds` and redaction are guardrails against accidental leaks, not an OS sandbox; isolate untrusted agents under a separate OS user when strict confinement is required.
- **Redaction is a guardrail, not a sandbox.** An agent that can run arbitrary programs as your user can transform a secret before printing it (for example, `pkc run -e X=… -- sh -c 'echo $X | rev'`). Bind valuable secrets to specific programs (`--cmds`) or hosts (`--hosts`). Don't add `sh`, `bash`, `python` or `node` to `pkc.cmds` for secrets an agent shouldn't be able to exfiltrate.
- `pkc get` asks for the master password, which agents don't have. The same applies to `--remember`: it lets a machine unlock itself, so use it only on machines you trust.
- A Pubky Ring login gives the machine a session scoped to `/priv/pubkeychain/`, not your identity key.

## Development

```sh
cargo test                                   # unit, KDBX fixture, and security regression tests
tests/interop.sh                             # KeePassXC round-trips in Docker
docker run -d --name pkc-postgres -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:17
TEST_PUBKY_CONNECTION_STRING=postgres://postgres:postgres@localhost:55432/postgres \
  cargo test --test e2e_testnet               # full flow on a local Pubky testnet
PKC_STAGING_PHRASE="…" PKC_STAGING_PASSWORD="…" \
  cargo test --test e2e_staging               # live staging, with a signed-up disposable identity

pkc web --port 8787 --no-open                # then: pnpm -C ui dev, and open
                                             # http://localhost:5173/#code=<code pkc web printed>
pnpm -C ui exec tauri dev                    # desktop app with hot reload
cargo build && pnpm -C ui e2e                # Playwright against pkc web (PKC_SHOTS=1 saves screenshots)
PKC_STAGING_PHRASE="…" PKC_STAGING_PASSWORD="…" pnpm -C ui e2e e2e/staging.spec.ts
```

The launch video, the walkthrough and the README animation are a [Remotion](https://remotion.dev) project in `media/`, cut from footage the app records of itself in its desktop layout (`?chrome=desktop`). Narration comes from [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) (model files in `~/.cache/kokoro`), using the lines in `media/src/narration.json`; music and sound effects are synthesised by `media/audio.py`. The demo vault the footage uses, `media/assets/demo.kdbx`, gets a year of edit history from `uv run media/demo_history.py media/assets/demo.kdbx` (safe to rerun):

```sh
cargo build && PKC_CAPTURE=1 pnpm -C ui exec playwright test capture --workers 1   # footage into media/public/footage
pnpm -C media install
pnpm -C media audio                                                                # narration, music, sound into media/public/audio
pnpm -C media studio                                                               # edit with live preview
pnpm -C media launch && pnpm -C media walkthrough                                  # renders into media/out
pnpm -C media hero && pnpm -C media social                                         # assets/hero.webp and media/out/social/
```
