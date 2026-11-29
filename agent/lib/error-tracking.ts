import { PostHog } from "posthog-node";
import { parseEnv } from "./env";
import { oncePerProcess } from "./process-once";
import { flushOnExit } from "./shutdown";

/**
 * Self-configuring bootstrap, matching ensureLogger(): each eve worker
 * process starts PostHog Error Tracking once, however many copies of this
 * module it loads (agent/lib/process-once.ts). A crash is only reported by
 * a process that started it, so ensureTelemetry() (agent/lib/telemetry.ts)
 * starts it wherever it starts the logger.
 *
 * The client's exception autocapture listens for uncaught exceptions and
 * unhandled rejections and sends each to PostHog Error Tracking. It keeps
 * Node's own outcome: with no other `uncaughtException` listener, it flushes
 * and then exits the process with code 1, as Node would have. It captures
 * without a person, since a crash belongs to no session. Errors that eve
 * catches and turns into a failed turn are not uncaught, and stay with the
 * `turn_failed` log line and the trace.
 *
 * Takes the token and host parseEnv validated, so it throws on an
 * incomplete environment like the other bootstraps, and reports to the
 * project and region the logs and LLM analytics go to.
 */
export function ensureErrorTracking(): void {
  oncePerProcess("error-tracking", () => {
    const env = parseEnv();
    const client = new PostHog(env.POSTHOG_PROJECT_TOKEN, {
      host: env.POSTHOG_HOST,
      enableExceptionAutocapture: true,
    });
    flushOnExit(client);
  });
}
