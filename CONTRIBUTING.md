# Contributing

Welcome — thanks for your interest in improving `adam`.

This project is a starter template for [eve](https://eve.dev) agents. Contributions
that make the skeleton clearer, safer, or easier to fork are especially valuable;
contributions that add domain-specific features usually belong in a fork instead.

## Ways to contribute

- Fix or report a bug.
- Improve the tests, the docs, or a confusing comment.
- Report problems you hit during installation or first run.
- Propose a change to the tooling, observability wiring, or defaults.

## Community guidelines

Be respectful. We follow the
[Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md).

## Filing an issue

Search the [open issues](https://github.com/ahcarpenter/adam/issues) first — if one
already covers your case, add your details as a comment rather than opening a duplicate.

Otherwise pick the matching form at
[new issue](https://github.com/ahcarpenter/adam/issues/new/choose):

- **Bug report** — something behaves differently than documented.
- **Feature suggestion** — something the starter should do and does not.
- **Question** — you are unsure how a piece works.

Security vulnerabilities do not go in the issue tracker. See [SECURITY.md](SECURITY.md).

## Development

Requires Node.js `24.x` (see [`.nvmrc`](.nvmrc)) and pnpm `12.x`.

```sh
pnpm install
cp env.example .env.local          # then fill it in — startup validates every var
pnpm dev                           # eve dev, TUI at http://127.0.0.1:2000
```

Before opening a pull request, run what CI runs:

```sh
pnpm check
```

It is the command CI runs on main after every push, and it stops at the first gate that
fails; the `check` script in [`package.json`](package.json) lists the gates. A pull
request's checks run part of it, as [How CI checks a change](#how-ci-checks-a-change)
describes. Its build is the compile-only
`pnpm build:check`, which sets CI's placeholder values for the four required variables,
so it needs neither Docker nor a filled-in `.env.local`. Those placeholders take
precedence over `.env.local`; any other variable set there still applies to the build.

`pnpm lint` and `pnpm format` auto-fix what the lint and format gates report.

`pnpm build` also prepares the agent's sandbox, as eve does on every build, and records
which provider the built agent uses. Off Vercel, that is Docker when the Docker daemon
answers within about 5 seconds; without it the build still succeeds, but the built agent
has no sandbox, and its first sandbox tool call fails asking you to start Docker and
rebuild. Run `pnpm build --skip-sandbox-prewarm` for a compile-only check, which is what
CI runs. Do not deploy output built that way: it may not be able to start its sandbox.

Run eve through `pnpm build`, `pnpm dev` and `pnpm eval`, not `eve` directly: they hand
the build its `ALLOW_ANONYMOUS_ACCESS` value
([`scripts/access-setting.ts`](scripts/access-setting.ts)).

See [docs/configuration.md](docs/configuration.md) for the environment variables and
[docs/observability.md](docs/observability.md) for how the telemetry is wired.

### How CI checks a change

Three gates, cheapest first. Each catches what the one before it cannot.

1. **At commit: the pre-commit hook.** `pnpm install` installs it. It checks the commit
   as staged: it sets unstaged edits and untracked files aside while it runs, and puts
   them back afterward. `git commit --no-verify` skips it.
   - Biome formats and lints staged TypeScript, JavaScript and JSON; Prettier formats
     staged Markdown, YAML and CSS.
   - Any staged TypeScript or JSON file also runs `tsc` and Knip, about a second.
   - Anything staged under `agent/`, or `package.json` or `pnpm-lock.yaml`, also runs
     `pnpm build:check`, about 6 seconds: eve's compiler catches what `tsc` cannot.
2. **On a pull request:
   [`pull-request.yml`](.github/workflows/pull-request.yml).** Main's ruleset requires
   its first two checks.
   - **`rules`** runs `pnpm check:rules`: lint, formatting, types, eve's build and Knip.
   - **`affected-tests`** runs `pnpm test:affected`, which picks the tests from what the
     pull request changed. The first rule that matches wins:
     1. Only documentation changed: no tests.
     2. A file outside `agent/`, `scripts/` and `evals/` changed, such as
        `package.json`, the lockfile, a config file or a workflow: every test. Any of
        them can change how every test builds or runs.
     3. A file under `agent/` other than a test changed: every test. The slowest tests
        have eve compile all of `agent/` in a child process, which Vitest's import
        graph cannot see.
     4. Otherwise, for tests, `scripts/` and `evals/`: the tests whose imports reach a
        changed file, by Vitest's import graph. `scripts/process-boundary.test.ts`
        runs with them, and fails if a test outside `agent/` starts a child process,
        which would hide its imports from that graph.

     Every test means the whole suite with the 95% coverage thresholds, and its report
     goes to Codecov. Rule 4 checks 95% over only the source files that changed, and
     sends Codecov nothing, since Codecov would read a partial report as lost coverage.
     The job summary says which tests ran and why. The rules are in
     [`scripts/test-selection.ts`](scripts/test-selection.ts).

   - **`budget`** times both checks against 5 minutes, from the push to the last one
     finishing. Over the budget it fails and names the largest part. It is not
     required, so a slow runner queue never blocks a merge.
3. **On main: [`ci.yml`](.github/workflows/ci.yml).** Every push runs **`full-suite`**,
   which is `pnpm check` with its coverage report sent to Codecov. Each push gets a run
   of its own that nothing cancels, so every commit gets its own verdict.
   - **A pass** is recorded as the ref `refs/full-suite-passed/<commit>`. GitHub deletes
     runs and check results after 90 days; the ref lasts as long as the repository. List
     them with `git ls-remote origin 'refs/full-suite-passed/*'`.
   - **A failure** opens the issue **Main is red**, or comments on it while it is open.
     It names the commit and the person who merged it. Fix forward with a pull request,
     or revert the commit. Close the issue by hand once main's newest commit passes:
     runs can finish out of order, so one passing run does not prove that.
   - **Production waits for it.** A Vercel Deployment Check holds each production
     deployment until `full-suite` passes on its commit. **Force Promote** on a
     deployment in Vercel bypasses the check in an emergency.
   - **Run it by hand** on any branch from the Actions tab: choose **CI**, then **Run
     workflow**. That suits a risky change whose pull request ran only some tests. A run
     by hand records nothing.

[One-time setup](docs/configuration.md#one-time-setup-repo-owner) lists the ruleset
and the Deployment Check, which a fork sets up itself.

### Agent tooling

The repository commits tooling for the coding agents that work on it, at project scope,
so it applies in this repository only, not across your other projects. Skills live once in
`.agents/skills/`, which Codex and other agents read; `.claude/skills` is a symlink to it,
so Claude Code sees the same files. Git must check the link out as a symlink: on Windows,
enable symlinks (Developer Mode) and clone with `git clone -c core.symlinks=true <url>`.

| What        | Where                                                                       | From                                                              |
| ----------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| MCP servers | [`.mcp.json`](.mcp.json), [`.codex/config.toml`](.codex/config.toml)        | Vercel, Braintrust, PostHog, Upstash                              |
| Plugin      | [`.claude/settings.json`](.claude/settings.json)                            | [`vercel/vercel-plugin`](https://github.com/vercel/vercel-plugin) |
| Skills      | [`.agents/skills/`](.agents/skills), [`skills-lock.json`](skills-lock.json) | PostHog, Vercel and Upstash: see [Agent skills](#agent-skills)    |

None of it ships in the deployed agent: eve loads skills from `agent/skills/` only, and
nothing here is placed there.

#### MCP servers

`.mcp.json` registers four hosted MCP servers that sign in through the browser:
`vercel`, `braintrust`, `posthog`, and `upstash`.

Codex reads the same four servers from `.codex/config.toml`, which you keep in step with
`.mcp.json` by hand. Codex loads a project's `.codex/config.toml` only after you trust the
project, so until you do, `codex mcp list` omits these servers. Once trusted, sign in with
`codex mcp login <name>`.

- **Approval:** Claude Code asks you to approve each server the first time you start
  `claude` in a checkout. Approvals are stored on your machine, not in the repository,
  so a fork or a fresh clone is asked again for all four. Approve only the ones you
  use; `claude mcp reset-project-choices` clears your answers.
- **Sign-in:** every server authenticates with OAuth, and nothing secret is committed.
  Sign in to each one separately: run `/mcp`, select the server, choose
  **Authenticate**, and finish in your browser, or run `claude mcp login <name>` from
  your shell. `/mcp` then lists it as connected, and it acts with the permissions of
  the account you signed in with.
- **No keys in `.mcp.json`:** a server that needs a key or token does not belong in a
  committed file. Add a server like that to your own config with
  `claude mcp add --scope local`, which stores it in `~/.claude.json`.
- **Generic endpoints:** each URL is the provider's generic one because this is a
  template: a URL tied to one team, project, or region would tie every fork to it. Keep
  a scoped URL in your own config the same way. A local entry with the same name takes
  precedence over the shared one for that checkout.

##### `vercel`

Vercel's [MCP server](https://vercel.com/docs/agent-resources/vercel-mcp), at
`https://mcp.vercel.com`. Once you log in, an agent can use it to:

- **Deploy:** create a preview or production deployment from a Git source or files
  (`create_deployment`), or cancel one (`cancel_deployment`).
- **Inspect deployments:** list and filter them by state, branch, or commit
  (`list_deployments`, `get_deployment`), and read their build logs
  (`list_deployment_events`).
- **Check a deployment:** fetch pages from it, including protected previews
  (`web_fetch_vercel_url`).
- **Debug production:** read grouped runtime errors and filtered runtime logs
  (`get_runtime_errors`, `get_runtime_logs`).
- **Look things up:** find your teams and projects, and search Vercel's docs.

It acts with your Vercel account's permissions. The
[tools reference](https://vercel.com/docs/agent-resources/vercel-mcp/tools) lists
everything else it exposes.

- When you sign in, grant access to the team that owns your project.
- For a URL scoped to your own team and project, run `vercel mcp --project` in a
  checkout linked with `vercel link`. Keep that URL in your own Claude Code config, not
  in `.mcp.json`: `claude mcp add --transport http --scope local vercel <url>` stores it
  in `~/.claude.json` and takes precedence over the shared entry for this checkout.

##### `braintrust`

Braintrust's [MCP server](https://www.braintrust.dev/docs/integrations/developer-tools/mcp),
at `https://api.braintrust.dev/mcp`. It reads and writes the Braintrust organization
you sign in to, which is where adam sends its AI traces: an agent can query logs and
traces, write prompts and scorers, edit datasets, and run evals.

- The committed URL is the US data plane. An EU organization uses
  `https://api-eu.braintrust.dev/mcp`, and a self-hosted one the MCP URL shown under
  **Settings > Data plane**. Add yours as a local entry named `braintrust`.
- This sign-in is separate from `bt login`, which authenticates the Braintrust CLI.

##### `posthog`

PostHog's [MCP server](https://posthog.com/docs/model-context-protocol), at
`https://mcp.posthog.com/mcp`. It reads and writes the PostHog project you sign in to,
which is where adam sends its logs and LLM analytics: an agent can run queries, read
error tracking, and manage insights and feature flags.

- One endpoint serves both regions: the sign-in routes you to US or EU by account.
- One connection is one account, with one active organization and project.
- To stop an agent writing to your project, add a local entry named `posthog` with
  `https://mcp.posthog.com/mcp?readonly=true`.

##### `upstash`

Upstash's [MCP server](https://upstash.com/docs/agent-resources/mcp), at
`https://mcp.upstash.com/mcp`. It reads and writes the Upstash account you sign in to: an
agent can inspect databases, run Redis commands, and create, change or delete resources.

- When you sign in, you choose your personal account or a team, and whether the
  connection is read-only. Choose read-only to stop an agent changing your data or your
  plan.
- It lists only what the account or team you choose owns, so a store made by the Deploy
  button or the Vercel Marketplace may not appear. Manage that one from the Vercel
  dashboard.

#### Vercel plugin

`.claude/settings.json` enables `vercel@claude-plugins-official`, which is
[`vercel/vercel-plugin`](https://github.com/vercel/vercel-plugin) as published in
Claude Code's official marketplace. It adds Vercel skills, subagents, and commands, and
injects Vercel context at session start because it detects an eve project.

- **Install it once:** a committed entry turns the plugin on but does not download it.
  Run `claude plugin install vercel@claude-plugins-official --scope project` in the
  repo. Until you do, the `/plugin` **Errors** tab reports it as enabled but not
  installed. The command leaves `.claude/settings.json` unchanged.
- **Telemetry is on by default:** the plugin reports its version, a random
  installation id, the agent you run it in, and the names of its own skills that get
  used. Set `VERCEL_PLUGIN_TELEMETRY=off` in the environment that launches your agent
  to disable it. Its
  [README](https://github.com/vercel/vercel-plugin#telemetry) lists every field.
- **It carries the same `vercel` MCP server:** the plugin bundles an entry for
  `https://mcp.vercel.com`. Claude Code connects to that endpoint once, using the
  `.mcp.json` entry, which outranks a plugin's.
- **Other agents:** the plugin also supports Cursor, Codex, and others through
  `npx plugins add vercel/vercel-plugin`, which installs to your user profile, not to
  the repository.

#### Agent skills

`.agents/skills/` vendors these skills. Claude Code (through the `.claude/skills` link)
and Codex load them on demand, with nothing to install.

| Skill                       | From                                                                           | Use it to                                                 |
| --------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `querying-posthog-data`     | [PostHog](https://github.com/PostHog/posthog/releases/tag/agent-skills-latest) | Query events, logs, errors and LLM traces                 |
| `exploring-llm-traces`      | PostHog                                                                        | See what the model did in one conversation                |
| `investigating-logs`        | PostHog                                                                        | Explain an error spike or a bad release                   |
| `investigating-error-issue` | PostHog                                                                        | Work through one error tracking issue                     |
| `ai-gateway`                | [`vercel/vercel-plugin`](https://github.com/vercel/vercel-plugin)              | Change the model, routing or budget on AI Gateway         |
| `vercel-functions`          | `vercel/vercel-plugin`                                                         | Configure and debug server code on Vercel                 |
| `upstash`                   | [`upstash/skills`](https://github.com/upstash/skills)                          | Work with Redis, rate limits and Upstash's other products |
| `writing-guidelines`        | [`vercel-labs/agent-skills`](https://github.com/vercel-labs/agent-skills)      | Review docs and prose against Vercel's writing handbook   |

- **Why these:** they cover the services adam uses.
  [ADR-009](docs/decisions/009-vendor-the-skills-for-the-services-adam-uses.md) records
  the choice.
- **They need the service:** the PostHog skills call the tools of the
  [`posthog`](#posthog) server, so sign in to it first.
- **Do not edit them:** they are copied from upstream as-is, which is why Biome and
  Prettier skip `.agents/skills/`. [`skills-lock.json`](skills-lock.json) records each
  skill's source and content hash, and [`.agents/NOTICE.md`](.agents/NOTICE.md) their
  licenses.
- **Refresh them by name, for a named agent:** run the command for the source you want
  and commit the result together with the lock file. The installer writes through the
  `.claude/skills` link into `.agents/skills/`, keeps the link, and leaves
  `agent/skills/` alone.

  ```sh
  npx skills add https://github.com/PostHog/posthog/releases/download/agent-skills-latest/skills.zip \
    --skill querying-posthog-data exploring-llm-traces investigating-logs investigating-error-issue \
    --agent claude-code --yes
  npx skills add vercel/vercel-plugin \
    --skill ai-gateway vercel-functions \
    --agent claude-code --yes
  npx skills add upstash/skills \
    --skill upstash \
    --agent claude-code --yes
  npx skills add vercel-labs/agent-skills \
    --skill writing-guidelines \
    --agent claude-code --yes
  ```

  `--skill '*'` would bring back every skill in a source. This is an eve project, so
  without `--agent` the installer targets eve and writes into `agent/skills/`, which
  would ship the skills inside the deployed agent. `npx skills update` does exactly that,
  because it takes no agent: do not use it here.

- **Skills run with your agent's permissions:** read one before relying on it.
  `exploring-llm-traces` carries Python scripts, `upstash` includes commands that
  install Upstash's CLI and set it up for your agents, and `writing-guidelines` fetches
  its rules from GitHub each time it runs.
- **Seen twice with the Vercel plugin:** it has its own `ai-gateway` and
  `vercel-functions`, listed as `vercel:ai-gateway` and `vercel:vercel-functions`.
- The `skills` installer sends anonymous usage telemetry unless `DISABLE_TELEMETRY=1`
  or `DO_NOT_TRACK=1` is set.

### Testing expectations

Coverage is gated at 95% for both the project and the patch, wherever the tests run:
[How CI checks a change](#how-ci-checks-a-change) says how much of it a pull request
checks. The unit-testable surface is `agent/lib/**` and `scripts/**`; the files that the
eve runtime executes, and the entry points of `pnpm connect`, of `pnpm build`, `pnpm dev` and `pnpm eval`, and of CI, are excluded from
coverage in both [`vitest.config.ts`](vitest.config.ts), which lists them, and
[`codecov.yml`](codecov.yml). If you add logic worth testing, put it in `agent/lib/` so
it can be tested.

For what a tool file may import, see
[Adding tools](docs/capabilities.md#adding-tools).

## Pull request lifecycle

We use the
[fork-and-pull model](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/getting-started/about-collaborative-development-models#fork-and-pull-model):

1. Fork the repository.
2. Create a topic branch from `main`.
3. Make your changes and run the checks above locally.
4. Push to your fork and open a pull request against `main`.
5. Respond to review feedback.

Keep a pull request to a single goal. A change that does three things is three pull
requests, and it will be reviewed faster as three.

For anything non-trivial, open an issue to discuss the approach before writing the code.
A contribution can be declined if it does not fit the project's goals, and it is better
to learn that before you have written it.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
feat(observability): emit failure logs and a throttling signal
fix: trim whitespace around the PostHog project token
docs: record the observability design and alerts
```

Group related changes into one commit. Write the message for someone reading `git log`
a year from now — say what changed and why, not what file you touched.

## Response times

Issues and pull requests are reviewed within **5 business days**, best effort. This is a
single-maintainer project; see [GOVERNANCE.md](GOVERNANCE.md) for how decisions are made.

The quality of the information in your issue or pull request directly affects how fast
it can be acted on. If the project is not archived, it is maintained.

## Licensing

Contributions are accepted under the same license as the project — Apache-2.0, see
[LICENSE](LICENSE). By opening a pull request you confirm you wrote the contribution or
otherwise have the right to submit it under that license.

## Writing style

- Be concise, and link out rather than restating.
- Explain _why_ a thing is the way it is. What it does is visible in the code; why it
  had to be that way is not.
- Keep documentation scannable — short sections, bullets over paragraphs.
