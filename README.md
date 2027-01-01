<img src="docs/assets/thumbnail.png" alt="adam: memory and RAG, traces and logs, evals, and strict CI gates for eve agents, already wired together. Built on eve, Upstash, Braintrust, PostHog, and OpenTelemetry." width="100%">

# adam

[![CI](https://img.shields.io/github/actions/workflow/status/ahcarpenter/adam/ci.yml?branch=main&label=CI&logo=githubactions&style=flat-square&logoColor=FFF&labelColor=000&color=000)](https://github.com/ahcarpenter/adam/actions/workflows/ci.yml)
[![Apache-2.0 license](https://img.shields.io/github/license/ahcarpenter/adam?label=License&logo=opensourceinitiative&style=flat-square&logoColor=FFF&labelColor=000&color=000)](https://github.com/ahcarpenter/adam/blob/main/LICENSE)
[![Node 24.x](https://img.shields.io/badge/Node-24.x-000?logo=nodedotjs&style=flat-square&logoColor=FFF&labelColor=000&color=000)](https://nodejs.org)

Meet **adam**, a starting point for [eve](https://eve.dev) agents that are meant to run
in production, with logging and tracing, evals (automated tests of the agent's
answers), dependency updates, and a 95% test coverage gate already wired together.

adam gives your agent memory, document search, and chat history (stored in Upstash
Redis), sends its logs and a trace of every model call to PostHog and Braintrust, and
runs lint, type checks, tests, and a real `eve build` in CI. You fork it and delete
what you do not need, instead of assembling it a second time.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fahcarpenter%2Fadam&project-name=adam&repository-name=adam&env=BRAINTRUST_API_KEY%2CPOSTHOG_PROJECT_TOKEN&envDescription=Braintrust%20API%20key%20and%20PostHog%20project%20token.%20The%20build%20fails%20until%20both%20are%20set.%20Upstash%20Redis%20is%20provisioned%20for%20you%2C%20and%20the%20model%20runs%20through%20Vercel%20AI%20Gateway%20and%20needs%20no%20key.&envLink=https%3A%2F%2Fgithub.com%2Fahcarpenter%2Fadam%2Fblob%2Fmain%2Fdocs%2Fconfiguration.md&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D&demo-title=adam%20live%20demo&demo-description=Conversations%20are%20recorded.%20No%20chat%20page%20in%20the%20browser%3A%20chat%20from%20eve%27s%20terminal%20client.&demo-url=https%3A%2F%2Fadam-umber.vercel.app&demo-image=https%3A%2F%2Fraw.githubusercontent.com%2Fahcarpenter%2Fadam%2Fmain%2Fdocs%2Fassets%2Fthumbnail.png)

The button asks for two values and shows a demo card for a live deployment, where
conversations are recorded. [Deploy to Vercel](#deploy-to-vercel) explains both.

[Quick start](#quick-start) ·
[Configuration](docs/configuration.md) ·
[Observability](docs/observability.md) ·
[Capabilities](docs/capabilities.md) ·
[Contributing](CONTRIBUTING.md) ·
[eve docs](https://eve.dev/docs)

## Quick start

You need:

- [Node.js](https://nodejs.org) `24.x` and pnpm `12.x`
- An [Upstash](https://upstash.com) Redis database, for its REST URL and token
- A [Braintrust](https://www.braintrust.dev) API key
- A [PostHog](https://posthog.com) project token
- A [Vercel AI Gateway](https://vercel.com/docs/ai-gateway) API key, or a Vercel project
  linked to your copy
- Optionally, Docker, for the agent's sandbox in a local `pnpm build`; see
  [Development](CONTRIBUTING.md#development)

1. Click **Use this template** at the top of the GitHub page, or clone it:

   ```sh
   git clone https://github.com/ahcarpenter/adam.git
   cd adam
   pnpm install
   ```

2. Fill in the environment - startup validates every variable, in every mode:

   ```sh
   cp env.example .env.local
   ```

   Every variable without a default must be filled: the Upstash Redis URL and token
   (under the `UPSTASH_REDIS_REST_` names or the Vercel Marketplace's `KV_REST_API_`
   names), `BRAINTRUST_API_KEY`, and `POSTHOG_PROJECT_TOKEN` (or the Vercel
   Marketplace's `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST`).
   See [Configuration](docs/configuration.md) for the full table.

3. Add a model credential. The model runs through the Vercel AI Gateway, so a local run
   also needs a gateway credential, which startup does not check. The simplest is an
   AI Gateway API key: set `AI_GATEWAY_API_KEY` in `.env.local`. A linked Vercel
   project works too. [Model access](docs/configuration.md#model-access) covers both
   paths, and what a Vercel team needs before the first call.

4. Start the agent:

   ```sh
   pnpm dev
   ```

   This opens eve's terminal UI, where you chat with the agent, and serves it on
   `http://127.0.0.1:2000`. To run the server alone, use `pnpm dev --no-ui`; it is
   up when it prints:

   ```text
   [DEV] ready at http://127.0.0.1:2000/
   ```

## Deploy to Vercel

The button above clones the repository and asks for two values: `BRAINTRUST_API_KEY` and
`POSTHOG_PROJECT_TOKEN`. The build fails until both are set. The PostHog host defaults
to the US address, `https://us.i.posthog.com`: set `POSTHOG_HOST` for a project in
another region.

Redis needs no value typed in: the button creates an Upstash Redis store from the
Vercel Marketplace, which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` on the
project. At that step the form asks you to choose a plan and a region for the store. A
team that has not added the Upstash integration before may also be asked to
[accept its terms](https://vercel.com/docs/cli/integration).

The model asks for nothing: it runs through the
[Vercel AI Gateway](https://vercel.com/docs/ai-gateway), which a Vercel deployment
reaches with its own project credentials and bills to the team's AI Gateway credits.

See [Configuration](docs/configuration.md) for what each value is.

A deployed copy is closed by default. Read [Sign-in](docs/configuration.md#sign-in) and
[Anonymous access](docs/configuration.md#anonymous-access) before you open it:

- **Closed** (the default) - only the project's own deployments and its Vercel team get
  in.
- **Sign in with Vercel** (`VERCEL_APP_CLIENT_ID`) - anyone who signs in is a named user
  with their own memory and chat history, and can run the agent's sandbox shell, file,
  and web-fetch tools and spend the model budget. `pnpm connect <url>` signs in from a
  terminal. An app admits any Vercel account unless you restrict it to your team:
  decide who may sign in, and set a spend limit, first.
- **Anonymous** (`ALLOW_ANONYMOUS_ACCESS=true`) - anyone can chat without signing in,
  with none of those tools; a signed-in caller keeps them.

The button also shows a demo card for a live deployment of this repository at
<https://adam-umber.vercel.app>, which is open both anonymously and with sign-in. It has no chat page in
the browser: the page at that address shows eve's status and the terminal connect
command. Chat with it from eve's terminal client, without signing in:

```sh
npx eve remote connect --url https://adam-umber.vercel.app
```

- **Conversations are recorded.** Your messages and the model's replies are sent in
  full to Braintrust and PostHog, so do not type anything private.
- **Without signing in, you can chat, and nothing else.** The agent remembers what you
  tell it within a session, remembers nothing of yours in a later session, and can search the deployment's shared document index. It
  has no shell, file, or web tools for a visitor who does not sign in, and each address
  is [rate limited](docs/configuration.md#anonymous-access).
- **A caller who signs in with Vercel gets more.** They get the sandbox shell, the file
  tools, and web fetch, with their own memory and chat history.
- **It runs under a spend limit.** When the limit is used up, the demo can be
  unavailable.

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
  collector. The design, the three
  alerts worth paging on, and how to verify the pipeline are in
  [docs/observability.md](docs/observability.md).
- **Quality gates in CI** - Biome, Prettier, `tsc`, a real `eve build`, and Knip at
  commit and on every pull request; the tests a pull request can affect, within 5
  minutes; and the whole Vitest suite at 95% project and patch coverage through Codecov
  after every push to main, recorded per commit. See
  [How CI checks a change](CONTRIBUTING.md#how-ci-checks-a-change).
- **Dependency automation** - Renovate, with the OpenTelemetry packages held on the
  SDK 2 line that eve 1.5 bundles.
- **Evals** - deterministic eval suites under `evals/`, reporting to their own
  Braintrust project.

## Why this starter

- **Fails fast, everywhere.** An incomplete environment stops the process at module
  load - in local dev too, not only in production.
- **Instrumentation cannot take down the agent.** eve fails a turn when a hook throws,
  so every hook catches its own errors: a failing log or metric call cannot end a
  user's turn.
- **Signals earn their place.** Each metric and log line maps to a question on-call
  actually has to answer; cardinality stays in logs and traces, not in metric labels.
- **CI builds, not just typechecks.** `tsc` does not run eve's compiler, so CI runs
  `eve build` - otherwise extension contract breaks are invisible until deploy.
- **The reasoning is written down.** Comments and docs say why a decision was made, not
  what the line does.

## When not to use this

adam is opinionated. The model runs through the Vercel AI Gateway, storage is Upstash
Redis, and telemetry goes to Braintrust and PostHog; startup refuses to run without the
Upstash, Braintrust, and PostHog values. Swapping any of them means editing code, not
only configuration. Sign-in is Sign in with Vercel only, and the agent has no chat page
in the browser. If those choices do not fit, start from [eve](https://eve.dev/docs)
itself.

## Commands

```text
pnpm check          # every CI gate, as main's CI runs it (run before a pull request)
pnpm check:rules    # the gates before the tests: lint, format, tsc, eve build, Knip
pnpm dev            # eve dev (terminal UI; server on http://127.0.0.1:2000)
pnpm build          # eve build, from its own copy of the project
pnpm start          # eve start (serve the built app)
pnpm build:check    # compile-only eve build with CI's placeholder environment
pnpm typecheck      # tsc
pnpm lint           # biome lint --write . (auto-fix)
pnpm lint:check     # biome lint . (no writes)
pnpm lint:ci        # biome ci . (lint + format, CI mode)
pnpm format         # biome check --write + prettier --write (md/yml/css)
pnpm format:check   # biome check + prettier --check
pnpm test           # vitest run
pnpm test:coverage  # vitest run --coverage (95% thresholds)
pnpm test:affected  # the tests the changes since --base <ref> (HEAD^1) can affect
pnpm eval           # eve eval
pnpm connect <url>  # sign in with Vercel, then open eve's client on a deployed agent
pnpm knip           # dead code / unused dependency scan
```

`pnpm build` also prepares the agent's sandbox; see [Development](CONTRIBUTING.md#development)
for what that needs and when to skip it.

## Learn more

- [Configuration](docs/configuration.md) - environment variables and one-time setup
- [Observability design](docs/observability.md) - signals, alerts, verification
- [Upstash capabilities](docs/capabilities.md) - memory, RAG, rate limiting
- [Spec, plan, and task history](specs/enterprise-boilerplate.md)
- [eve documentation](https://eve.dev/docs)

## Contributing

Contributions are welcome - see [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and
[SUPPORT.md](SUPPORT.md) for where to ask questions.

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). Security
vulnerabilities go through [SECURITY.md](SECURITY.md), never the issue tracker.

## License

Apache-2.0 - see [LICENSE](LICENSE).
