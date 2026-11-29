import { ensureErrorTracking } from "./error-tracking";
import { ensureLogger } from "./logger";
import { ensureMetrics } from "./metrics";

/**
 * Bootstraps every telemetry pipeline in the current process: the logger
 * (PostHog Logs), the meter (OTLP metrics, when configured) and PostHog
 * Error Tracking. Safe to call any number of times; each pipeline guards
 * itself (agent/lib/process-once.ts).
 *
 * eve decides which authored modules a process loads and in what order, so
 * every file eve loads from agent/channels, agent/hooks,
 * agent/instrumentation, agent/tools and agent/extensions calls this at
 * import, before any of its own code can log or crash.
 * agent/telemetry-entry-points.test.ts fails for a file that does not. A new
 * pipeline is added here, not in each entry point.
 *
 * Throws on an incomplete environment (via parseEnv), so a misconfigured
 * process fails at startup in every mode, local dev included.
 */
export function ensureTelemetry(): void {
  ensureLogger();
  ensureMetrics();
  ensureErrorTracking();
}
