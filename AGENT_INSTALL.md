# Install optbrew 1.3.0 for your agent

Use Node.js **22.4+**. Chrome or Edge enables rendered measurements. The six
hosts are Codex, Claude Code, Antigravity, Cursor, OpenCode, and Pi.

## Install and verify

From a trusted directory, choose a comma-separated list of hosts.

```sh
npx --yes --package optbrew@1.3.0 optbrew install --agents codex,claude-code --scope user --dry-run --json
npx --yes --package optbrew@1.3.0 optbrew install --agents codex,claude-code --scope user --json
npx --yes --package optbrew@1.3.0 optbrew doctor --agents codex,claude-code --scope user --json
```

Review `targets` from the dry run. After installation, check `node_ok` and
each target's `file_present`, `registered`, `skill_readable`, and `ok`.
A new managed installation contains the CLI in each skill directory: `node <skill-root>/bin/optbrew.mjs --version`. `doctor` also reports `runtime_ok`, `runtime_readable` and `runtime_mode`. Registration `ok` is not a runtime launch test; the separate `--version` step confirms startup. A docs-only or different-version target is never silently upgraded or re-registered: managed setup stops before changes, so use the standalone CLI or review uninstall and a fresh setup. Start a new agent session and invoke `$optbrew`.

The extracted standalone skill ZIP can also run `node optbrew/bin/optbrew.mjs install` with the same options. Its original layout is supported, with only the known skill and executable files copied. Native host import of the ZIP is unchanged.

The pinned PowerShell helper runs this sequence for Codex and Claude Code by default.

```powershell
irm https://raw.githubusercontent.com/nowwcastle-sudo/optbrew/v1.3.0/install.ps1 | iex
```

Download the helper and pass `-Agents antigravity,cursor,opencode,pi` to choose
different hosts. Windows rejects managed `--scope project`. Use `--scope user`
or the native host installer. On POSIX, pass `--scope project --project <dir>`
for an owner-controlled project. See [host paths](docs/platforms.md).

For a Google API key, use `optbrew key set google` at a local terminal.
The CLI reads hidden input and manages the local credential store.
`optbrew key status google` reports status without printing the key.

## Uninstall

Use the same agents and scope. Review `--dry-run` first.

```sh
npx --yes --package optbrew@1.3.0 optbrew uninstall --agents codex,claude-code --scope user --dry-run --json
npx --yes --package optbrew@1.3.0 optbrew uninstall --agents codex,claude-code --scope user --json
```
