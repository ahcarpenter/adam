import { AgentMemory } from "@upstash/agentkit-sdk";
import type { Redis } from "@upstash/redis";
import type {
  MemoryProvider,
  MemoryToolsContext,
  MemoryTurnStartedContext,
} from "eve/memory";
import winston from "winston";
import { neverThrow } from "./diagnostics";

/** The most old facts one caller's first turn copies. */
const copyLimit = 1000;

/**
 * How many old facts are saved at once. Each save waits for the slot's index
 * to catch up, which takes seconds on a live database, so saving them one
 * after another would hold the caller's first reply for that long per fact.
 */
const saveBatchSize = 10;

/**
 * The id adam's memory used before the memory slot for the caller whose
 * slot scope value is `scope`: the principal id, with `:` replaced by `_` as
 * AgentKit writes it into keys. eve's byPrincipal scope is `local-dev` for
 * local development and otherwise the JSON of
 * [principal type, authenticator, issuer, principal id]. `null` when the
 * value is neither, which no caller adam serves has.
 */
export function legacyUserId(scope: string | readonly string[]): string | null {
  if (scope === "local-dev") return scope;
  if (typeof scope !== "string") return null;
  try {
    const parts: unknown = JSON.parse(scope);
    const id = Array.isArray(parts) ? parts.at(-1) : undefined;
    return typeof id === "string" ? id.replaceAll(":", "_") : null;
  } catch {
    return null;
  }
}

/**
 * Wraps a memory provider so that a signed-in caller's facts saved before
 * the move to the memory slot are copied into the slot on that caller's
 * first turn, through the slot's own save_memory, and then recalled by the
 * slot like any fact.
 *
 * The old facts are read from AgentKit's shared `agentkit` index, where the
 * extension's save_memory wrote them. They are copied, not moved: the old
 * keys stay until someone deletes them (docs/configuration.md). A marker
 * key per scope makes the copy run once; save_memory keys a fact by its
 * text, so a turn that races another, or a retry after a failure, saves the
 * same records again rather than duplicates. Remove this wrapper in a later release, once callers who
 * would return have had their first turn.
 */
export function copyingLegacyFacts(
  provider: MemoryProvider,
  redis: Redis,
): MemoryProvider {
  const legacy = new AgentMemory({ redis });

  async function copyFacts(context: MemoryTurnStartedContext): Promise<void> {
    const marker = `adam:memory-copied:${context.memory.scope.key}`;
    if (await redis.get(marker)) return;

    const userId = legacyUserId(context.memory.scope.value);
    // Reading through AgentMemory would create the old index when it is
    // missing, as on a database that never had one or after it was dropped
    // (docs/configuration.md); describe() reads without creating.
    const hasOldFacts =
      userId !== null && (await legacy.searchIndex.index.describe()) !== null;
    if (hasOldFacts) {
      const facts = await legacy.list({ userId, limit: copyLimit });
      // The save tool reads only the slot's scope and the session, which a
      // recall context carries too.
      const tools = await provider.tools?.(
        context as unknown as MemoryToolsContext,
      );
      const save = tools?.save_memory;
      if (!save) throw new Error("the memory slot offers no save_memory");
      const toolContext = context as unknown as Parameters<
        typeof save.execute
      >[1];
      for (let from = 0; from < facts.length; from += saveBatchSize) {
        await Promise.all(
          facts
            .slice(from, from + saveBatchSize)
            .map(({ text }) => save.execute({ text }, toolContext)),
        );
      }
    }
    await redis.set(marker, "1");
  }

  return {
    ...provider,
    recall: {
      async "turn.started"(context) {
        // A recall that throws fails the caller's turn, so a copy that
        // fails is logged and tried again on the next turn, the marker
        // being unset; save_memory keys a fact by its text, so a retry
        // saves the same records again. The log call runs inside
        // neverThrow because the logger can be failing too.
        await copyFacts(context).catch((error: unknown) => {
          neverThrow("memory copy logging", () => {
            winston.error("copy of earlier memory failed", {
              event: "memory_copy_failed",
              sessionId: context.session.id,
              reason: error instanceof Error ? error.message : String(error),
            });
          });
        });
        return provider.recall["turn.started"](context);
      },
    },
  };
}
