import { randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import type { SessionInfo } from "eve/context";
import type { HookContext } from "eve/hooks";
import winston from "winston";
import { neverThrow } from "./diagnostics";

/** How long an anonymous session's stored data outlives its last turn. */
export const anonymousRetentionSeconds = 24 * 60 * 60;

let client: Redis | undefined;

function redis(): Redis {
  client ??= Redis.fromEnv();
  return client;
}

type SessionContext = { session: Pick<SessionInfo, "id" | "auth"> };

/**
 * The AgentKit user id of an anonymous turn's session, with `:` replaced by
 * `_` as the extension does; `null` for any other caller. The caller rule is
 * agent/lib/agentkit-user.ts's: an anonymous turn is keyed by its session.
 */
export function anonymousUser({ session }: SessionContext): string | null {
  const { id, auth } = session;
  if ((auth.current ?? auth.initiator)?.principalType !== "anonymous") {
    return null;
  }
  return id.replaceAll(":", "_");
}

/**
 * The set of an anonymous session's memory keys. It lives outside the
 * `agentkit:` prefixes, so AgentKit's search index never reads it.
 */
function memoryKeysOf(user: string): string {
  return `adam:session-memory-keys:${user}`;
}

/**
 * Saves a memory under an anonymous session's user id, from anonymousUser,
 * and records its key in the session's set, in one Upstash transaction: both
 * land or neither does, so no anonymous memory exists that the end of the
 * session's turns cannot find and expire. The same transaction gives the
 * memory and the set 24 hours. Returns the memory's id.
 * agent/tools/agentkit__save_memory.ts calls this.
 *
 * The extension's own save cannot join a transaction, so this writes the
 * memory itself, as AgentKit 0.20's AgentMemory.add does: the document
 * `{ text, userId, createdAt }` at `agentkit:memory:<user>:<random UUID>`.
 * agent/extensions/agentkit.test.ts fails if the extension's own save stops
 * writing the same key layout and document.
 */
export async function saveAnonymousMemory(
  user: string,
  text: string,
): Promise<string> {
  const id = randomUUID();
  const index = memoryKeysOf(user);
  const key = `agentkit:memory:${user}:${id}`;
  await redis()
    .multi()
    .json.set(key, "$", { text, userId: user, createdAt: Date.now() })
    .sadd(index, key)
    .expire(key, anonymousRetentionSeconds)
    .expire(index, anonymousRetentionSeconds)
    .exec();
  return id;
}

/**
 * Puts a 24-hour expiry on what an anonymous session has stored in AgentKit,
 * so a public demo does not keep visitors' data indefinitely. Run at the end
 * of every turn, which makes the 24 hours count from the session's last
 * turn.
 *
 * AgentKit 0.20 cannot do this itself: its memory has no expiry option, and
 * its chat-history `ttlSeconds` is one value for the whole deployment, which
 * would expire signed-in callers' history too.
 *
 * Only anonymous callers are touched, by the same caller rule as
 * agent/lib/agentkit-user.ts, and only the keys that module's session-keyed
 * user id produces: `agentkit:chat:<user>:<session>`, and the memory keys
 * saveAnonymousMemory recorded for the session. Two round trips, whatever
 * the size of the database: one reads the recorded keys, one expires them,
 * the chat history and the record itself.
 */
export async function expireAnonymousSession(
  ctx: Pick<HookContext, "session">,
): Promise<void> {
  const user = anonymousUser(ctx);
  if (user === null) return;

  const index = memoryKeysOf(user);
  const memories = await redis().smembers(index);
  const pipeline = redis().pipeline();
  for (const key of [`agentkit:chat:${user}:${user}`, index, ...memories]) {
    pipeline.expire(key, anonymousRetentionSeconds);
  }
  await pipeline.exec();
}

/**
 * The hook handler for every way a turn ends. A failed expiry is logged and
 * goes no further: it must not fail the turn it follows, and the session's
 * next turn sets the expiry again. The log call runs inside neverThrow, as
 * every hook's does, because the logger can be failing too.
 */
export async function onAnonymousTurnEnded(
  _event: unknown,
  ctx: Pick<HookContext, "session">,
): Promise<void> {
  try {
    await expireAnonymousSession(ctx);
  } catch (error) {
    neverThrow("anonymous expiry logging", () => {
      winston.warn("anonymous session expiry failed", {
        event: "anonymous_expiry_failed",
        sessionId: ctx.session.id,
        reason: error instanceof Error ? error.message : String(error),
      });
    });
  }
}
