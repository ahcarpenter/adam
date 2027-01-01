# ADR-010: Register Upstash's MCP server

## Status

Accepted

## Date

2027-01-01

## Context

[ADR-004](004-commit-agent-tooling-without-secrets.md) left Upstash's MCP server out of
the repository because it authenticated only with an API key, and the later records kept
that choice. Upstash now
[hosts the server](https://upstash.com/docs/agent-resources/mcp) with OAuth sign-in
through the browser, so registering it commits no secret. adam keeps its data in Upstash.

## Decision

- Register `https://mcp.upstash.com/mcp` as `upstash` in `.mcp.json` and
  `.codex/config.toml`, with no key or token.
- Everything else in ADR-009, and what it carries forward, stands.

## Alternatives Considered

### Leave each contributor to add it

- Rejected: every contributor and fork would set it up by hand, and agents would have
  Upstash's skill without its tools.

## Consequences

- A fresh clone asks to approve four servers.
- The sign-in can change and delete resources and change billing plans. A read-only
  connection, chosen on Upstash's consent page, prevents that.
