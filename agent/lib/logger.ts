import { logs } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import {
  BatchLogRecordProcessor,
  LoggerProvider,
} from "@opentelemetry/sdk-logs";
import { OpenTelemetryTransportV3 } from "@opentelemetry/winston-transport";
import winston from "winston";
import type TransportStream from "winston-transport";
import { ensureOtelDiagnostics } from "./diagnostics";
import { parseEnv } from "./env";
import { oncePerProcess } from "./process-once";
import { RequestFlushProcessor } from "./request-flush";
import { telemetryResource } from "./resource";
import { flushOnExit } from "./shutdown";

export interface ConfigureLoggerOptions {
  level?: string;
  /** Extra transports appended to the JSON console transport (e.g. the OTel bridge). */
  extraTransports?: TransportStream[];
}

const structuredFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.json(),
);

/** Configures winston's default logger with JSON console output plus any extras. */
export function configureDefaultLogger(
  options: ConfigureLoggerOptions = {},
): void {
  winston.configure({
    // LOG_LEVEL is read through parseEnv by ensureLogger, not from
    // process.env here: an unrecognized level silently drops every record.
    level: options.level ?? "info",
    format: structuredFormat,
    transports: [
      new winston.transports.Console(),
      ...(options.extraTransports ?? []),
    ],
  });
}

/**
 * Transports attached to winston's module-level default logger, which
 * winston's typings do not expose — this accessor keeps the reach-through
 * cast in exactly one place (ensureLogger and its tests both need it).
 */
export function defaultTransports(): unknown[] {
  return (winston as unknown as { default: { transports: unknown[] } }).default
    .transports;
}

/**
 * Self-configuring bootstrap: makes the current process's winston default
 * logger ready to use. The eve runtime executes hooks, tools, and
 * instrumentation in separate workers, so no single startup call can
 * configure them all — instead, every logging module calls ensureLogger()
 * once (at import time) and gets JSON console output plus the OTel bridge
 * exporting to PostHog Logs. Throws on an incomplete environment (via
 * parseEnv) so a misconfigured process fails at startup in every mode,
 * local dev included. No-op when the default logger already has transports.
 *
 * The logger provider is registered once per process, not once per copy of
 * this module: a process that loads the module twice configures both copies'
 * winston, and both bridge into the one provider the OTel logs API holds.
 */
export function ensureLogger(): void {
  if (defaultTransports().length > 0) return;

  const env = parseEnv();
  ensureOtelDiagnostics();
  oncePerProcess("logger-provider", () => {
    const provider = new LoggerProvider({
      resource: telemetryResource(env.OTEL_SERVICE_NAME),
      processors: [
        // The batch timer alone loses records: it never fires on an
        // instance suspended after its response, so the queue waits for a
        // later request or dies with the instance. RequestFlushProcessor
        // exports under each request's waitUntil instead.
        new RequestFlushProcessor(
          new BatchLogRecordProcessor({
            exporter: new OTLPLogExporter({
              url: `${env.POSTHOG_HOST}/i/v1/logs`,
              headers: {
                Authorization: `Bearer ${env.POSTHOG_PROJECT_TOKEN}`,
              },
            }),
          }),
        ),
      ],
    });
    logs.setGlobalLoggerProvider(provider);
    flushOnExit(provider);
  });
  configureDefaultLogger({
    level: env.LOG_LEVEL,
    extraTransports: [new OpenTelemetryTransportV3()],
  });
}
