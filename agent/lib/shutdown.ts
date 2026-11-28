import { diag } from "@opentelemetry/api";

/** The flush surface shared by the OTel log and metric providers. */
export interface FlushableProvider {
  shutdown(): Promise<void>;
}

/**
 * Drains a provider's batch queue before the process ends.
 *
 * eve owns this for the trace pipeline it registers, but the log and metric
 * providers are built per worker (the eve runtime runs authored modules in
 * separate processes, so no single startup call can reach them all) and
 * nothing else flushes them.
 *
 * `beforeExit` only — installing a SIGTERM/SIGINT listener would suppress
 * Node's default signal handling and race the runtime's own graceful
 * shutdown. `beforeExit` fires only when the event loop drains on its own,
 * which a server never does, so this is a backstop and not the guarantee: a
 * hard kill or a suspended serverless instance discards everything queued
 * since the last export, however old. Logs are exported per request instead
 * (see RequestFlushProcessor); metrics are flushed by eve.
 */
export function flushOnExit(provider: FlushableProvider): void {
  process.once("beforeExit", () => {
    provider.shutdown().catch((error: unknown) => {
      diag.error("telemetry provider shutdown failed", error);
    });
  });
}
