<img src="docs/assets/thumbnail.png" alt="eve Enterprise Starter: memory and RAG, traces and logs, evals, and strict CI gates for eve agents, already wired together. Built on eve, Upstash, Braintrust, PostHog, and OpenTelemetry." width="100%">

# adam

[![CI](https://img.shields.io/github/actions/workflow/status/ahcarpenter/adam/ci.yml?branch=main&label=CI&logo=githubactions&style=flat-square&logoColor=FFF&labelColor=000&color=000)](https://github.com/ahcarpenter/adam/actions/workflows/ci.yml)
[![Apache-2.0 license](https://img.shields.io/github/license/ahcarpenter/adam?label=License&logo=opensourceinitiative&style=flat-square&logoColor=FFF&labelColor=000&color=000)](LICENSE)
[![Node 24.x](https://img.shields.io/badge/Node-24.x-000?logo=nodedotjs&style=flat-square&logoColor=FFF&labelColor=000&color=000)](https://nodejs.org)
[![Built with eve](https://img.shields.io/badge/Built%20with-eve-000?logo=vercel&style=flat-square&logoColor=FFF&labelColor=000&color=000)](https://eve.dev)

**A production-shaped starting point for [eve](https://eve.dev) agents.**

adam comes with observability, evals, dependency automation, and a 95% coverage gate
already wired together. It gives your agent memory, document search, and chat history on Upstash Redis, sends
its logs and AI traces to PostHog and Braintrust, and runs lint, type checks, tests, and
a real `eve build` in CI. Fork it and delete what you do not need, instead of
assembling it a second time.

<img src="docs/assets/demo.png" alt="eve's terminal client connected to the adam live demo: asked what it can do, the agent answers, then saves a fact to memory with its Save memory tool." width="100%">

## Table of contents

- [What's included](#whats-included)
- [Why this starter](#why-this-starter)
- [Installation](#installation)
  - [Deploy to Vercel](#deploy-to-vercel)
- [Quickstart](#quickstart)
  - [Chat with the live demo](#chat-with-the-live-demo)
  - [Run it locally](#run-it-locally)
  - [Commands](#commands)
- [Configuration](#configuration)
  - [Access](#access)
- [Contributing](#contributing)
- [License](#license)

## What's included

- **Agent runtime** - [eve](https://eve.dev) with the AI SDK, the model routed through
  the Vercel AI Gateway: no provider key, and one optional, validated variable to
  change the model.
- **Memory, RAG, and chat history** - Upstash Redis via AgentKit, plus per-address rate
  limiting. See [Capabilities](docs/capabilities.md).
- **Sign-in** - optional Sign in with Vercel, verified with eve's own OIDC verifier, and
  a terminal helper that signs in through the browser. Off until a deployment sets one
  public value. A signed-in caller gets the agent's tools, not only an identity. See
  [Sign-in](docs/configuration.md#sign-in).
- **Observability** - structured winston logs to PostHog, AI traces to Braintrust and
  PostHog LLM analytics, crashes to PostHog Error Tracking, OTel metrics to any OTLP
  collector. See [Observability design](docs/observability.md) for the signals, the
  three alerts worth paging on, and how to verify the pipeline.
- **Quality gates in CI** - Biome, Prettier, `tsc`, a real `eve build`, Knip, and Vitest
  at 95% project and patch coverage through Codecov.
- **Dependency automation** - Renovate, with the eve/AgentKit contract pairing already
  encoded so a bump cannot silently break `eve build`.
- **Evals** - deterministic eval suites under `evals/`, reporting to their own
  Braintrust project.

## Why this starter

- **Fails fast, everywhere.** An incomplete environment stops the process at module
  load, in local dev too, not only in production.
- **Instrumentation cannot take down the agent.** Every hook runs inside `neverThrow`,
  so a failing log or metric call is caught there rather than ending a user's turn.
- **Signals earn their place.** Each metric and log line maps to a question on-call
  has to answer; cardinality stays in logs and traces, not in metric labels.
- **CI builds, not just typechecks.** `tsc` does not run eve's compiler, so CI runs
  `eve build`; otherwise extension contract breaks stay invisible until deploy.
- **The reasoning is written down.** Comments and docs say why a decision was made, not
  what the line does.

## Installation

Requires [Node.js](https://nodejs.org) `24.x` and pnpm `12.x`.

Click **Use this template** on GitHub, or clone the repository:

```bash
git clone https://github.com/ahcarpenter/adam.git
cd adam
pnpm install
```

### Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fahcarpenter%2Fadam&project-name=adam&repository-name=adam&env=BRAINTRUST_API_KEY%2CPOSTHOG_PROJECT_TOKEN&envDescription=Braintrust%20API%20key%20and%20PostHog%20project%20token.%20The%20build%20fails%20until%20both%20are%20set.%20Upstash%20Redis%20is%20provisioned%20for%20you%2C%20and%20the%20model%20runs%20through%20Vercel%20AI%20Gateway%20and%20needs%20no%20key.&envLink=https%3A%2F%2Fgithub.com%2Fahcarpenter%2Fadam%2Fblob%2Fmain%2Fdocs%2Fconfiguration.md&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D&demo-title=adam%20live%20demo&demo-description=Conversations%20are%20recorded.%20No%20chat%20page%20in%20the%20browser%3A%20chat%20from%20eve%27s%20terminal%20client.&demo-url=https%3A%2F%2Fadam-umber.vercel.app&demo-image=https%3A%2F%2Fraw.githubusercontent.com%2Fahcarpenter%2Fadam%2Fmain%2Fdocs%2Fassets%2Fthumbnail.png)

The button clones the repository into a new Vercel project:

- **It asks for two values:** `BRAINTRUST_API_KEY` and `POSTHOG_PROJECT_TOKEN`. The
  build fails until both are set. Set `POSTHOG_HOST` for a PostHog project outside the
  US region; the default is `https://us.i.posthog.com`.
- **It creates the Redis store:** an Upstash Redis store from the Vercel Marketplace,
  which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Choose a plan and a region for
  it in the form. A team new to the Upstash integration may also be asked to
  [accept its terms](https://vercel.com/docs/cli/integration).
- **The model needs no key:** it runs through the
  [Vercel AI Gateway](https://vercel.com/docs/ai-gateway), which a Vercel deployment
  reaches with its own project credentials and bills to the team's AI Gateway credits.
- **The deployment starts closed:** it answers only the project's own deployments and
  its Vercel team until you open it. See [Access](#access).

The button also shows a demo card for the [live demo](#chat-with-the-live-demo).

## Quickstart

### Chat with the live demo

A deployment of this repository runs at <https://adam-umber.vercel.app>, open to
anyone. Chat with it from eve's terminal client, with no setup and no sign-in:

```bash
npx eve remote connect --url https://adam-umber.vercel.app
```

- **Conversations are recorded.** Your messages and the model's replies are sent in
  full to Braintrust and PostHog, so do not type anything private.
- **Without signing in, you can chat, and nothing else.** The agent remembers what you
  tell it within a session and can search the deployment's shared document index. It
  has no shell, file, or web tools for a visitor who does not sign in, and each address
  is [rate limited](docs/configuration.md#anonymous-access).
- **A caller who signs in with Vercel gets more:** the sandbox shell, the file tools,
  and web fetch, with their own memory and chat history.
- **It runs under a spend limit.** When the limit is used up, the demo can be
  unavailable.

The page at that address has no chat in the browser: it shows eve's status and the
terminal connect command.

### Run it locally

Copy the environment template, then fill it in. Startup validates every variable, in
every mode:

```bash
cp env.example .env.local
```

Fill every variable that has no default, as [Configuration](#configuration) lists, and
add a model credential: set `AI_GATEWAY_API_KEY` in `.env.local`, or link a Vercel
project as [Model access](docs/configuration.md#model-access) describes. Startup does
not check the model credential, so a missing one fails at the first model call.

Start the agent, with its terminal UI at <http://127.0.0.1:2000>:

```bash
pnpm dev
```

If it stops at `Failed to evaluate authored module`, a variable is missing or invalid.
`eve dev` does not say which one; `pnpm build --skip-sandbox-prewarm` names each one.

### Commands

| Command              | What it does                                                    |
| -------------------- | --------------------------------------------------------------- |
| `pnpm check`         | Every CI gate, as CI runs it (run before a pull request)        |
| `pnpm dev`           | `eve dev`, with the terminal UI at `http://127.0.0.1:2000`      |
| `pnpm build`         | `eve build`                                                     |
| `pnpm build:check`   | Compile-only `eve build` with CI's placeholder environment      |
| `pnpm typecheck`     | `tsc`                                                           |
| `pnpm lint`          | `biome lint --write .` (auto-fix)                               |
| `pnpm lint:check`    | `biome lint .` (no writes)                                      |
| `pnpm lint:ci`       | `biome ci .` (lint and format, CI mode)                         |
| `pnpm format`        | `biome check --write` and `prettier --write` (md, yml, css)     |
| `pnpm format:check`  | `biome check` and `prettier --check`                            |
| `pnpm test`          | `vitest run`                                                    |
| `pnpm test:coverage` | `vitest run --coverage` (95% thresholds)                        |
| `pnpm eval`          | `eve eval`                                                      |
| `pnpm connect <url>` | Sign in with Vercel, then open eve's client on a deployed agent |
| `pnpm knip`          | Dead code and unused dependency scan                            |

`pnpm build` also prepares the agent's sandbox; see
[Development](CONTRIBUTING.md#development) for what that needs and when to skip it.

## Configuration

Copy [`env.example`](env.example) to `.env.local`. The key variables:

| Variable                                              | Required   | Purpose                                                                    |
| ----------------------------------------------------- | ---------- | -------------------------------------------------------------------------- |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Yes        | Memory, RAG, chat history, rate limiting                                   |
| `BRAINTRUST_API_KEY`                                  | Yes        | AI trace export                                                            |
| `POSTHOG_PROJECT_TOKEN`                               | Yes        | Log export, LLM analytics, error tracking                                  |
| `POSTHOG_HOST`                                        | No         | PostHog region host (default `https://us.i.posthog.com`)                   |
| `AI_GATEWAY_MODEL`                                    | No         | Gateway model ID, `provider/model` (default `openai/gpt-5`)                |
| `AI_GATEWAY_API_KEY`                                  | Off Vercel | Model credential, unless you link a Vercel project; not checked at startup |
| `ALLOW_ANONYMOUS_ACCESS`                              | No         | `true` opens a chat-only agent to anyone (default `false`)                 |
| `VERCEL_APP_CLIENT_ID`                                | No         | Sign in with Vercel app client ID; unset means no sign-in                  |

- The Redis pair is also accepted as `KV_REST_API_URL` and `KV_REST_API_TOKEN`, the
  names the Vercel Marketplace sets.
- The PostHog pair is also accepted as `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and
  `NEXT_PUBLIC_POSTHOG_HOST`.

[docs/configuration.md](docs/configuration.md) has every variable, the logging and
OpenTelemetry settings, and the one-time setup for a new repository.

### Access

A deployed copy is closed: until you configure sign-in or set
`ALLOW_ANONYMOUS_ACCESS=true`, it answers only the project's own deployments and its
Vercel team.

- **Sign in with Vercel:** register an app on your team and set its client ID as
  `VERCEL_APP_CLIENT_ID`. Anyone who signs in is a named user with their own memory and
  chat history, and `pnpm connect <url>` signs in from a terminal. It takes no vendor
  account, no secret, and no package; only someone with a Vercel account can sign in.
- **Anonymous access:** `ALLOW_ANONYMOUS_ACCESS=true` opens the deployment to anyone,
  instead of sign-in or as well. A visitor who does not sign in can chat and has no
  tools; a signed-in caller keeps the shell, file, and web-fetch tools.

> [!WARNING]
> Signing in is access, not only an identity. A signed-in caller can run commands in
> the agent's sandbox, read and write files there, fetch web pages, and spend the model
> budget, and an app admits any Vercel account unless you restrict it to your team.
> Every conversation, signed in or not, is traced in full. Decide who may sign in, and
> set a spend limit, first.

Read [Sign-in](docs/configuration.md#sign-in) and
[Anonymous access](docs/configuration.md#anonymous-access) before opening a deployment.

### Further reading

- [Configuration](docs/configuration.md) - environment variables and one-time setup
- [Observability design](docs/observability.md) - signals, alerts, verification
- [Upstash capabilities](docs/capabilities.md) - memory, RAG, rate limiting
- [Architecture decisions](docs/decisions/README.md) - why the big choices were made
- [Spec, plan, and task history](specs/enterprise-boilerplate.md)
- [eve documentation](https://eve.dev/docs)

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and
[SUPPORT.md](SUPPORT.md) for where to ask questions.

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). Report security
vulnerabilities through [SECURITY.md](SECURITY.md), never the issue tracker.

## License

[Apache-2.0](LICENSE) © 2026 Andrew Carpenter
