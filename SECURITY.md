# Security Policy

## Reporting a vulnerability

**Do not open a public issue for a security vulnerability.**

Report it privately through GitHub:

**[Report a vulnerability](https://github.com/ahcarpenter/adam/security/advisories/new)**

Private vulnerability reporting is enabled on this repository, so that form creates a
draft advisory visible only to you and the maintainer. If you cannot use it, email
<drewwcarpenter@gmail.com> instead.

### What to include

1. **Project** — the repository and the affected commit, tag, or version.
2. **Public** — whether the issue has already been discussed or disclosed publicly, with
   links if so.
3. **Description** — what the vulnerability is, how to reproduce it, and what an attacker
   gains. Proof-of-concept code, logs, or a failing test all help.
4. **Impact** — which deployments are affected and under what configuration.

## What to expect

- Acknowledgement within **5 business days**.
- An assessment of whether the report is accepted, with reasoning either way.
- A best-effort fix. This is a single-maintainer project, so there is no guaranteed
  remediation window.
- Coordinated disclosure: please keep the report confidential until a fix is published.
  You will be notified at the same time as the public announcement, and credited in the
  advisory unless you ask not to be.

## Supported versions

| Version          | Supported |
| ---------------- | --------- |
| `main`           | Yes       |
| Anything earlier | No        |

There are no tagged releases yet. Fixes land on `main`.

## Security notes for anyone deploying this starter

This repository is a template. Three things about it matter before you point it at
real traffic:

- **A deployment is closed until you open it.** `agent/channels/eve.ts` rejects every
  production caller its auth list does not recognize, which leaves the project's own
  Vercel deployments and team, until you configure sign-in or open it.
  `VERCEL_APP_CLIENT_ID` turns on Sign in with Vercel: a caller is accepted as a named
  user only with an ID token that Vercel signed and issued to that one app, checked
  against Vercel's published keys, and a token that fails the check is rejected, never
  admitted as anonymous. The terminal helper is a public client with PKCE, so no client
  secret exists to leak; it passes the token to eve's client as a command-line
  argument, visible in that machine's process list while the client runs.
  Signing in is access, not only an identity: whoever the app admits can run commands
  in the sandbox, read and write files there, fetch web pages through the agent, and
  spend the model budget, and an app admits any Vercel account unless you restrict it
  to your team. On a deployment that is not open to anonymous callers they get web
  search and the sub-agent as well. No setting keeps sign-in and withholds those tools.
  `ALLOW_ANONYMOUS_ACCESS=true` opens the deployment to anyone, for a public
  demo, and in the same step takes eve's default tools away from anonymous callers:
  no sandbox shell or files, no web fetch, no web search, no sub-agent. A caller with
  an identity, which includes anyone who signs in, keeps the shell, file and web-fetch
  tools, decided again before every model call, and eve's two task tools that come with
  the shell; web search and the sub-agent are off for every caller on such a deployment.
  The task tools stay on for every later turn of a session where a background command
  has started, so an anonymous caller who knows that session's id is offered them too,
  without the shell. That caller cannot stop the earlier command: eve holds another
  caller's message until the running turn ends, and a turn does not end while its
  background commands run; read
  [Anonymous access](docs/configuration.md#anonymous-access).
  Deleting the five gated tool files in
  `agent/tools/` (`bash.ts`, `read_file.ts`, `write_file.ts`, `edit_file.ts` and `web_fetch.ts`) is what
  withholds those tools from signed-in callers there. Keep the two `agentkit__` files in
  that folder: they are adam's memory tools, which key each caller's memories, and
  `agentkit__save_memory.ts` records each anonymous memory where the 24-hour expiry
  finds it. Without them the extension's own memory tools take over, which in a built
  agent ignore adam's keying, and anonymous memories never expire. A
  visitor gets chat with memory and chat history kept per session and expired 24
  hours after the session's last turn, and the document search tools (`search`,
  `search_aggregate`, `search_count`). The search index is shared, not per visitor,
  so every document in it is readable by anyone: put only public material in it. A
  visitor can spend the model budget limited only by the per-address
  [rate limit](docs/configuration.md#anonymous-access), and everything they send is
  exported as the next point describes. The tools are removed when the agent is built, so the setting has to be present at
  build time too; an agent built with one value and started with the other answers
  `500` to every request. Do not set it without a spend limit in front of the model.
  See [Sign-in](docs/configuration.md#sign-in) and
  [Anonymous access](docs/configuration.md#anonymous-access).

- **Telemetry exports message content.** The trace policy in
  `agent/instrumentation/otel.ts` sets `recordInputs` and `recordOutputs` to `true` for
  every environment and audience, and `agent/channels/eve.ts` classifies every
  conversation as `public` so eve keeps the caller's principal ids on those spans.
  Braintrust, PostHog, and the OTLP collector (when `OTEL_EXPORTER_OTLP_ENDPOINT` is set)
  therefore receive full message history and model output. That holds for a signed-in
  user too, whose principal id, containing their Vercel user id, goes to Braintrust and
  PostHog with the content. Failure logs additionally carry
  eve's error message, which can quote model input. Treat all three as content stores, and
  turn these off before handling regulated data. Vercel Agent Runs receives operational
  metadata without message content or user identifiers:
  `agent/instrumentation/agent-runs.ts` redacts inputs and outputs from every span it
  gets and drops principal ids, the principal-scoped memory store id, and app-authored
  runtime context such as the PostHog distinct id. See [docs/observability.md](docs/observability.md).
- **Secrets live in the environment.** `.env*` is git-ignored and `env.example` carries
  no values. Provision real credentials through your platform's secret storage, not the
  repository.

A vulnerability in a dependency of this template — eve, the AI SDK, AgentKit — should be
reported to that project. Report it here if the flaw is in how this repository wires the
dependency together.
