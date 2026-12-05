# eve Agent App

This project uses the eve framework. Before writing code, read the relevant guide
from the installed eve package docs. In most installs, those docs are at
`node_modules/eve/docs/`. In workspaces or local package installs, resolve the
installed `eve` package location first and read its `docs/` directory. If
package docs are unavailable, use https://eve.dev/docs as a fallback.

Before implementing an integration yourself, use
`eve registry search <query>` or `eve registry list` to discover available
integrations. Inspect one with `eve registry view <item>`, then install it with
`eve add <item>`.

## Local checks

Before committing, run only the compile and lint checks on your own machine: `pnpm typecheck`
and `pnpm build:check` to compile, and `pnpm lint:check` to lint. The pre-commit hook
lints and formats staged files, and runs `tsc`, Knip and eve's build when what you
staged needs them.

- Never run the full test suite locally.
- Do not run the tests a change affects as a gate before pushing. CI runs them on each
  pull request, and runs every gate, the full suite included, after every push to main.
- You may still run a single test you are writing to reproduce a bug, or to show
  that your fix turns it from failing to passing.
- Report which local checks you ran, and leave the rest to CI.
- For coding agents, this section replaces CONTRIBUTING's "run what CI runs" step.
  Human contributors keep that step.
