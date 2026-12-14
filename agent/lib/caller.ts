import type { SessionAuth } from "eve/context";
import { type DynamicToolEntry, defineDynamic } from "eve/tools";
import { parseEnv } from "#lib/env";

/**
 * The caller a turn acts for, when that caller has an identity; `null` for
 * an anonymous caller and for a turn with no caller at all.
 *
 * The caller of the active turn decides, with the session's initiator
 * standing in when a turn has no caller of its own. An anonymous follow-up
 * on a session a named user started is therefore not that user, and knowing
 * a session id must not be enough to act as its initiator. Session admission
 * is eve's separate check: it decides who may send into a session at all,
 * and every turn it admits still has its tools decided by this rule.
 *
 * The tools a caller is offered on a deployment open to anonymous callers
 * (offeredToIdentifiedCallers, below) go through this one rule. Memory does
 * not: eve's byPrincipal scope decides it (agent/memory/agentkit.ts).
 */
export function identifiedCaller(
  auth: SessionAuth,
): NonNullable<SessionAuth["current"]> | null {
  const caller = auth.current ?? auth.initiator;
  if (!caller || caller.principalType === "anonymous") return null;
  return caller;
}

/**
 * One of eve's default tools, as the file in agent/tools/ that brings it back
 * exports it. Read the comment in agent/agent.ts for why these tools exist.
 *
 * On a deployment open to anonymous callers, agent/agent.ts builds the agent
 * without eve's default tools, and this returns a resolver eve runs before
 * every model call: it offers `tool` to an identified caller and nothing to
 * an anonymous one. On a closed deployment it returns `tool` unchanged, as
 * eve's own default.
 *
 * It reads ALLOW_ANONYMOUS_ACCESS when the tool file loads, which is both
 * when the agent is built and when it starts. That value must match the one
 * agent/agent.ts was built with. The channel refuses every request when it
 * does not (refuseMismatchedAccess, agent/lib/access-stamp.ts), and
 * agent/caller-tools.test.ts pins that.
 */
export function offeredToIdentifiedCallers<Tool extends DynamicToolEntry>(
  tool: Tool,
) {
  if (!parseEnv().ALLOW_ANONYMOUS_ACCESS) return tool;
  return defineDynamic((ctx) =>
    identifiedCaller(ctx.session.auth) ? tool : null,
  );
}
