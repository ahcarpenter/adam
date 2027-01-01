import { defineAgent } from "eve";
import { assertBuildAccess } from "#lib/access-guard";
import { parseEnv } from "#lib/env";

// eve resolves this module at compile time and does not import it when the
// built agent starts, so both settings below are read by `eve build` and
// `eve dev`, and parseEnv() here fails the build on an incomplete
// environment. A started process is covered by the same check in
// agent/instrumentation/.
const env = parseEnv();
assertBuildAccess(env.ALLOW_ANONYMOUS_ACCESS);

export default defineAgent({
  // A string model ID routes through the Vercel AI Gateway, so no provider
  // key is involved.
  model: env.AI_GATEWAY_MODEL,
  // An anonymous caller must not reach eve's default tools: the sandbox
  // shell and files, web fetch, web search and the sub-agent. A deployment
  // that admits anonymous callers is therefore built without them, and the
  // ones that can be decided per caller come back for callers who have an
  // identity: each is a file in agent/tools/ that exports it through
  // offeredToIdentifiedCallers (agent/lib/caller.ts), a resolver eve runs
  // before every model call, which offers the tool to an identified caller
  // and nothing to an anonymous one. On a closed deployment those files
  // export eve's own tool unchanged.
  // Web search and the sub-agent tool cannot be decided per caller: eve
  // fixes them when the agent is built, so on an open deployment they are
  // off for everyone, signed-in callers included. eve's task tools,
  // eve__task_wait and eve__task_cancel, come with bash, which can hand a
  // long command to a background task: eve offers them on a turn whose
  // caller gets bash, and on every later turn of a session that has started
  // a task. On a session that predates recorded members, an anonymous follow-up is offered them too,
  // with no shell, but finds no task to wait for or stop: eve holds another
  // caller's message until the running turn ends, and a turn does not end
  // while its tasks work.
  // Those files read the same setting as this one. The build holds it as a
  // constant, and the channel refuses every request when the process starts with
  // the other value (refuseMismatchedAccess in agent/lib/access-guard.ts), so an agent
  // built with one value and started with the other answers 500 rather than
  // serving tools the build did not intend.
  // What stays for an anonymous caller is not a default tool: chat and
  // document search (search, search_aggregate, search_count), whose index is
  // shared by every caller and so readable by anyone. A visitor has no
  // memory: the memory slot's byPrincipal scope is off for them. Read
  // "Anonymous access" in docs/configuration.md.
  defaultTools: !env.ALLOW_ANONYMOUS_ACCESS,
  build: {
    // @opentelemetry/winston-transport loads winston-transport at runtime
    // through createRequire, which the bundler copies into the function
    // unresolved: bundled, the function fails to start with "Cannot find
    // module 'winston-transport'". Kept external, winston ships with its
    // whole package tree, winston-transport included, in the deployed
    // function's node_modules, where that require finds it. Listing
    // winston-transport alone is not enough: eve then bundles winston itself
    // and leaves winston's own requires (logform) pointing at the build
    // machine's paths.
    externalDependencies: ["winston"],
  },
});
