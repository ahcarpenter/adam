# ADR-009: Vendor the skills for the services adam uses

## Status

Accepted

## Date

2027-01-01

## Context

[ADR-008](008-vendor-only-the-writing-guidelines-skill.md) vendored only
`writing-guidelines`. adam sends its logs, errors and AI traces to PostHog, reaches its
model through Vercel AI Gateway and keeps its data in Upstash. Instructions for those
services were available only from plugins that each person or agent had to install, and
Codex and agents that load a repository's skills alone had none of them.

## Decision

- Vendor these in `.agents/skills/`, unedited and with their helper scripts:
  - from PostHog: `querying-posthog-data`, `exploring-llm-traces`, `investigating-logs`
    and `investigating-error-issue`;
  - from Vercel's plugin: `ai-gateway` and `vercel-functions`;
  - from Upstash: `upstash`, its one skill for all its products.
- Keep `writing-guidelines`.
- Record each source in `skills-lock.json`, and the license texts and notices in
  [`.agents/`](../../.agents/NOTICE.md), because the repository is public.
- Take PostHog's skills from its skills release. Its plugin
  [stopped bundling skills](https://github.com/PostHog/ai-plugin/pull/311) and its MCP
  server hands them out instead.
- Everything else in ADR-006 stands, including the rule that skills stay out of
  `agent/skills/`.

## Alternatives Considered

### Leave the skills to each person's plugins

- Rejected: it depends on what each person installed, and Codex gets nothing from a
  Claude Code plugin.

### Vendor each source's whole set

- Rejected: it is hundreds of skills, most for products adam does not use, and every
  agent reads the list of them at the start of each conversation.

### Vendor only Upstash's Redis client skill

- Rejected: the one `upstash` skill also covers rate limiting and Redis costs.

## Consequences

- A fork gets eight skills, including ones for services it may replace.
- The copies do not update by themselves. Refreshing one is a pull request.
- PostHog rebuilds its release under the same address, so that source cannot be pinned:
  the hash in `skills-lock.json` shows which content was copied.
- A Claude Code user with the Vercel plugin on sees `ai-gateway` and `vercel-functions`
  twice, once from each.
- ADR-008 keeps its record; only its status changes.
