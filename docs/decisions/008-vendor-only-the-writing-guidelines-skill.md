# ADR-008: Vendor only the writing-guidelines skill

## Status

Superseded by [ADR-009](009-vendor-the-skills-for-the-services-adam-uses.md)

## Date

2026-12-06

## Context

[ADR-006](006-keep-agent-skills-in-a-shared-folder.md) kept three of Vercel's agent
skills in `.agents/skills/`. Only `writing-guidelines` has ever run. `deploy-to-vercel`
duplicates what the Vercel MCP server and plugin already do, and `vercel-optimize`
stops at its own preflight by default because it supports only Next.js, SvelteKit, Nuxt
and part of Astro, not eve. It offers only a limited platform and scanner audit there.

## Decision

- Vendor only `writing-guidelines` in `.agents/skills/`, with `.claude/skills` still a
  symlink to that folder.
- Remove `deploy-to-vercel` and `vercel-optimize` and their `skills-lock.json` entries.
- Everything else in ADR-006 stands: the Codex MCP configuration, the shared folder and
  the rule that skills stay out of `agent/skills/`.

## Alternatives Considered

### Keep all three skills

- Rejected: two of them carry about 160 files that nothing uses, and one of them
  offers only a limited audit on this framework.

### Remove the shared skills folder altogether

- Rejected: `writing-guidelines` is in use and the folder is where each agent looks.

## Consequences

- A fork gets one skill, so the refresh command names only `writing-guidelines`.
- Deploying and Vercel cost analysis go through the Vercel MCP server and plugin.
- ADR-006 keeps its record; only its status changes.
