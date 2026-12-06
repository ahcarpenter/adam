# ADR-006: Keep agent skills in one shared folder that each agent reads

## Status

Superseded by [ADR-008](008-vendor-only-the-writing-guidelines-skill.md)

## Date

2026-12-05

## Context

[ADR-004](004-commit-agent-tooling-without-secrets.md) vendored three of Vercel's agent
skills into `.claude/skills/`, which only Claude Code reads. Codex and other agents read
`.agents/skills/`, so they could not see the skills, and Codex could not see the MCP
servers in `.mcp.json` either, because it reads its own TOML file.

## Decision

- Keep the three skills in `.agents/skills/`, the real folder in git, and make
  `.claude/skills` a symlink to it, so no agent gets a second copy.
- Give Codex the same three servers in `.codex/config.toml`, kept in step with
  `.mcp.json` by hand.
- Everything else in ADR-004 stands: nothing that needs a secret is committed, the
  plugin stays in `.claude/settings.json`, and the skills stay out of `agent/skills/`.

## Alternatives Considered

### Copy the skills into each agent's folder

- Rejected: copies drift, and the refresh command would have to run per agent.

### Symlink `.agents/skills` to `.claude/skills`

- Rejected: the installer's shared folder is `.agents/skills`, and the agents beyond
  Claude Code read that one.

## Consequences

- Codex and Claude Code list the same skills; the refresh command still uses
  `--agent claude-code` and writes through the link.
- A checkout must keep symlinks, and Codex needs the project trusted before it loads
  `.codex/config.toml`.
- Only Codex was chosen for MCP servers; another agent needs its own entry.
