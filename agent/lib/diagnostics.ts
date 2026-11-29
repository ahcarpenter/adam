import { DiagConsoleLogger, DiagLogLevel, diag } from "@opentelemetry/api";
import { oncePerProcess } from "./process-once";

/**
 * Surfaces OpenTelemetry's own failures. Exporters and batch processors
 * report a rejected export (bad token, wrong region host, 4xx from ingest)
 * through `diag` and otherwise swallow it, so without a diag logger the
 * telemetry pipeline fails completely silently.
 *
 * Deliberately the console logger and not winston: a log-export failure
 * reported through winston would be bridged back into the log exporter that
 * just failed, and each failure would generate the next one. Console output
 * is picked up by the platform's own runtime logs.
 *
 * Installed once per process, like the providers it reports on: `diag` is
 * the process's, however many copies of this module the process loads.
 */
export function ensureOtelDiagnostics(): void {
  oncePerProcess("otel-diagnostics", () => {
    diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);
  });
}

/**
 * Contains a telemetry failure so it cannot become the incident.
 *
 * A hook handler that throws fails the running turn, so in the hooks this is
 * what keeps a logging or metric call that fails from ending a user's turn.
 * Inside the auth walk a throw would replace the limiter's 403 with a 500.
 *
 * Reported through `diag` (console) rather than winston — winston is one of
 * the things that can be failing here.
 */
export function neverThrow(what: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    diag.error(`${what} failed`, error);
  }
}
