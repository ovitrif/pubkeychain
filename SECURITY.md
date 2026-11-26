# Security Policy

## Reporting a vulnerability

Please do not open a public GitHub issue for security vulnerabilities.

Use GitHub's private security advisory form instead:
https://github.com/ovitrif/pubkeychain/security/advisories/new

Include reproduction steps, affected component (`pkc` CLI, agent daemon, MCP server, web UI, or desktop app), and impact.

## Trust model notes

See the [Security model](README.md#security-model) section of `README.md` for what Pubkeychain guarantees and where the OS trust boundary sits:

- **In scope:** secret disclosure across `agent.sock` or `pkc web`, policy bypasses (`pkc.cmds`, `pkc.hosts`, `pkc.reveal`, master-password gates), HTTP redirect/URL injection leaks, redaction bypasses on standard encodings, SSRF in favicon fetching, KDBX encryption/merge data loss, and plaintext secret persistence.
- **Same-user OS boundary:** running an untrusted agent under the same OS user account as the vault owner shares `HOME` dotfiles, user-writable tool directories, and same-user process inspection. Strict confinement of untrusted agents requires OS-level user or sandbox isolation.
- **Unsigned desktop builds:** until macOS release builds are code-signed with Keychain access-control entitlements, Touch ID is opt-in and app-gated rather than hardware-enforced by the Keychain.
