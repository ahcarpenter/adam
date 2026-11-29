# Observability design

How logs, metrics, and traces are wired, what each signal is for, and how to tell
whether the pipeline is actually working. See [configuration](configuration.md) for the
environment variables referenced here.

## Questions on-call has to answer

Every signal below exists to answer one of these. A signal that answers none
of them should not be added.

1. **Are turns failing, and why?** — `agent.turns{agent.turn.outcome}` for the
   rate (`completed` / `failed` / `cancelled`), the `turn_failed` log line for
   the `code`, message, and `errorId` behind it, and `model_failed` and
   `model_attempt_failed` for the model's own errors, given up on or retried. Quote the `errorId` to find
   eve's own log line for the failure.
2. **How slow is a turn?** — `agent.turn.duration`, read at p95/p99. Never
   as an average.
3. **Are tool calls failing?** — `agent.tool_calls`, keyed by
   `agent.tool.name` and `agent.tool.status` (`completed`, `failed`,
   `rejected`, `interrupted` or `abandoned`), plus the `tool_call_failed`
   log line. It carries the same `code`, message and `errorId` as
   `turn_failed`. A call that did not fail but was stopped logs "tool call
   stopped" instead, with eve's `settleReason` (such as `turn-cancelled` or
   `authorization-required`) and `settleCause` (who rejected it, such as
   `policy:<name>`).
4. **Are callers being throttled?** — `agent.rate_limit.rejections` and the
   `rate_limit_rejected` log. This happens in the auth walk before a session
   exists, so no trace records it.
5. **What did this specific conversation do?** — the Braintrust trace, or
   PostHog LLM analytics filtered by `posthog.distinct_id`.
6. **Did a worker crash?** - PostHog Error Tracking, which groups the
   uncaught exceptions and unhandled rejections that end a worker process.
   No turn outcome or trace records a crash outside a turn.

## Signals

`agent/instrumentation/` is the wiring point for traces, one file per
destination plus `otel.ts` for the settings they share;
`agent/lib/logger.ts`, `agent/lib/metrics.ts` and `agent/lib/error-tracking.ts`
bootstrap the other three once per process. `ensureTelemetry()` in
`agent/lib/telemetry.ts` runs all three, and every file eve loads from
`agent/channels/`, `agent/hooks/`, `agent/instrumentation/`, `agent/tools/`
and `agent/extensions/` calls it at import, because eve decides which of them
a process loads first. `agent/telemetry-entry-points.test.ts` fails for a file
that does not, so a new file there starts with that call, and a new pipeline
is added to `ensureTelemetry()` alone.

- **Logs** — `ensureLogger()` gives each process JSON console output plus an
  OTel bridge to PostHog Logs, stamped with `service.name` and
  `deployment.environment.name`. Any authored file logs through
  `import winston from "winston"`; records emitted inside a span carry
  trace/span ids, and every line from `agent/lib/observability.ts` carries
  `sessionId` and a stable `event` name. Failure lines include eve's error
  `code`, `message` and `errorId`. The message is written by whatever failed
  and can quote model input — PostHog Logs is therefore a content store, on
  the same footing as the traces the trace policy already sends. Every
  handler runs inside `neverThrow`: a hook that throws fails the turn it runs
  in, so without it instrumentation could end the turn it is describing.
- **Metrics** — `ensureMetrics()` registers a meter provider only when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Neither PostHog nor Braintrust
  ingests OTLP metrics, so there is no default destination and the
  instruments are no-ops until you point them at a collector. Attribute keys
  are dotted and namespaced under `agent.` (not `eve.`, which the runtime
  reserves), and every one is a closed set — outcome, channel kind, tool
  name; ids and addresses stay in logs and traces where cardinality is free.
- **Traces** — eve emits one GenAI span tree per turn (`invoke_agent`,
  `agent.step`, `chat`, `execute_tool`). `braintrust.ts` sends its AI spans
  to Braintrust through `@braintrust/otel`'s `BraintrustSpanProcessor`
  (Braintrust's own eve integration still declares a `capture` field eve no
  longer accepts); `posthog.ts` sends them to PostHog LLM analytics, linked to
  the authenticated user through the `posthog_distinct_id` runtime context.
  The trace policy in `otel.ts` states `recordInputs`/`recordOutputs`
  explicitly and turns both on for every environment and audience, where
  eve's default would keep content only in development and for public
  conversations; eve honors an explicit policy for every audience. Outside
  development eve records the caller's principal ids on spans only for
  public conversations, so `agent/channels/eve.ts` sets `audience: "public"`
  (tracing only; `auth` still controls access). Together, Braintrust, PostHog, and the OTLP
  collector (when `OTEL_EXPORTER_OTLP_ENDPOINT` is set) receive full message
  history and model output: all three are content stores, and PostHog and
  Braintrust also get the user's principal id. For a user who signed in with
  Vercel that id contains their Vercel user id, and nothing about signing in
  narrows the capture. Vercel Agent Runs is not:
  `agent-runs.ts` redacts inputs and outputs from every span eve sends it
  and drops principal ids, the principal-scoped memory store id, and
  app-authored runtime context (the PostHog distinct id), so it receives
  operational metadata without message content or user identifiers (model,
  token counts, timing, span names, status, and eve's opaque run and
  session ids, which Agent Runs groups traces by). Tests pin the policy,
  what each destination receives, and the audience. Turn both off, and drop the audience,
  before pointing this at regulated traffic.
- **Errors** - `ensureErrorTracking()` starts a `posthog-node` client with
  exception autocapture in each process that bootstraps telemetry, against
  the same project and host as the logs. An uncaught exception or unhandled
  rejection goes to PostHog Error Tracking without a person, since a crash
  belongs to no session, and the stack still prints to stderr. Node's outcome
  is kept: with no other `uncaughtException` listener the client flushes, then
  exits the process with code 1. A failed turn is not a crash: eve catches it,
  so it stays with `turn_failed` and the trace. The message and stack can quote
  whatever the failing code held, so Error Tracking is a content store like
  PostHog Logs.
- **Request spans** - not recorded. `traceChannelRequests` is `false` in
  `otel.ts`, as is eve's default, so no route gets the low-cardinality SERVER
  span (route template and method, never the concrete URL) that `true` would
  wrap each inbound channel request in; only Agent Runs on Vercel and the OTLP
  collector would receive it (PostHog and Braintrust keep only AI spans).
  Turn traces, model calls, tool calls, logs and metrics do not depend on it,
  and Vercel's own request log still records every request. It was first
  turned off because eve ended a streamed response's spans twice, logging
  `You can only call end() on a span once` at error level on every stream
  request; eve 0.83.3 fixed that, so turning it on is now only a choice of
  what those two destinations receive. A test pins the setting.

One deliberate omission: sampling is 100%, which suits this volume — set
`OTEL_TRACES_SAMPLER` (honored by eve's trace pipeline) when traffic makes that
expensive.

Telemetry is split by environment so an incident dashboard never shows local
or preview traffic: Braintrust projects are `adam` / `adam-preview` /
`adam-dev` (from `VERCEL_ENV`), evals report to `adam-evals`, and every log
and metric carries `deployment.environment.name`. PostHog separation is by
project token — use a different one per Vercel environment.

## Alerts

None are defined in code; PostHog and Braintrust own them. Create these
three, and nothing that pages on a cause (CPU, memory, a pod restart):

| Alert            | Condition                                                         | Severity | First move                                                                                    |
| ---------------- | ----------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------- |
| Turns failing    | `agent.turns{agent.turn.outcome=failed}` > 1% over 5 min          | page     | Group `turn_failed` logs by `code`; open one failing session's Braintrust trace.              |
| Turns slow       | `agent.turn.duration` p99 > 60s over 10 min                       | page     | Compare model-call span duration against tool spans in a slow trace.                          |
| Tool degradation | `agent.tool_calls{agent.tool.status!=completed}` > 5% over 15 min | ticket   | Group `tool_call_failed` by `tool` and `code`; check Upstash Redis health for AgentKit tools. |

Thresholds are starting points — replace them with numbers from your own
traffic once there is a week of it.

## Verifying the pipeline

Instrumentation is code and can be wrong, and only the log path is exercised
by ordinary traffic on failure. After changing any of it:

1. Force a tool failure in dev, then find `event=tool_call_failed` in
   PostHog Logs by `sessionId`, with fields structured (not
   `[object Object]`).
2. Confirm the same turn appears in Braintrust under the `-dev` project.
3. Exceed the [rate limit](configuration.md#anonymous-access) with one POST
   more than it allows inside a minute, and confirm one
   `rate_limit_rejected` line per rejection.
4. With `OTEL_EXPORTER_OTLP_ENDPOINT` set, confirm `agent.turns` and
   `agent.turn.duration` arrive with the expected attributes.
5. Throw from a timer in a dev worker and confirm one `$exception` in PostHog
   Error Tracking, and that the process still exits with code 1.

An export that fails (bad token, wrong region host) surfaces on stderr via
the OTel diagnostic logger rather than disappearing — check there first when
a signal is missing. A `service_name_drift` warning at startup means logs and
metrics are landing under a different service than traces, which happens if
the package is renamed without updating `OTEL_SERVICE_NAME`.
