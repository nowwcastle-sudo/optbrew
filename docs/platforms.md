# Managed host installation

Use Node.js 22.4 or later. The CLI accepts a comma-separated list of agents.
Paths are relative to the user's home or to the selected project.

| Agent | User scope | Project scope (POSIX) |
| --- | --- | --- |
| `codex` | `.agents/skills/optbrew` | `.agents/skills/optbrew` |
| `claude-code` | `.claude/skills/optbrew` | `.claude/skills/optbrew` |
| `antigravity` | `.gemini/config/skills/optbrew` | `.agent/skills/optbrew` |
| `cursor` | `.cursor/skills/optbrew` | `.cursor/skills/optbrew` |
| `opencode` | `.config/opencode/skills/optbrew` | `.opencode/skills/optbrew` |
| `pi` | `.pi/agent/skills/optbrew` | `.pi/skills/optbrew` |

```sh
optbrew install --agents codex,claude-code --scope user --dry-run --json
optbrew install --agents codex,claude-code --scope user --json
optbrew doctor --agents codex,claude-code --scope user --json
optbrew uninstall --agents codex,claude-code --scope user --dry-run --json
```

Files and records live under `.optbrew/installs/<scope>` in the selected scope.
Install defaults to links (junctions on Windows) and supports `--strategy copy`.
The installer refuses conflicting unmanaged destinations. Use `uninstall`
with the same scope to remove registered targets.

Managed `--scope project` fails immediately on Windows. Use user scope or
the host's own project installation. On POSIX, include `--project <dir>` for
each project-scope command. The installer checks path ancestry and ownership.

See [agent installation](../AGENT_INSTALL.md) for pinned npm and PowerShell commands.
