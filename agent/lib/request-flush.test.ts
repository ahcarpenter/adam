import { diag } from "@opentelemetry/api";
import {
  BatchLogRecordProcessor,
  InMemoryLogRecordExporter,
  LoggerProvider,
  type LogRecordProcessor,
  type ReadWriteLogRecord,
} from "@opentelemetry/sdk-logs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestFlushProcessor } from "./request-flush";

// waitUntil is the Vercel request boundary. The mock records what a request
// would be asked to wait for, and otherwise behaves like the real one, which
// does nothing outside a Vercel request.
const waitUntil = vi.hoisted(() => vi.fn());
vi.mock("@vercel/functions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vercel/functions")>();
  waitUntil.mockImplementation(actual.waitUntil);
  return { waitUntil };
});

const record = {} as ReadWriteLogRecord;

function fakeInner(forceFlush: () => Promise<void> = async () => undefined) {
  return {
    onEmit: vi.fn(),
    forceFlush: vi.fn(forceFlush),
    shutdown: vi.fn().mockResolvedValue(undefined),
  } satisfies LogRecordProcessor;
}

/** The promise the request was asked to wait for, by registration order. */
function registeredFlush(index = 0): Promise<unknown> {
  const promise = waitUntil.mock.calls[index]?.[0];
  if (!(promise instanceof Promise)) throw new Error("no flush registered");
  return promise;
}

describe("RequestFlushProcessor", () => {
  beforeEach(() => {
    waitUntil.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("queues the record and registers one flush with the request", async () => {
    const inner = fakeInner();
    const processor = new RequestFlushProcessor(inner);

    processor.onEmit(record);

    expect(inner.onEmit).toHaveBeenCalledWith(record, undefined);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    // Deferred, so the rest of the request's records join the same export.
    expect(inner.forceFlush).not.toHaveBeenCalled();
    await registeredFlush();
    expect(inner.forceFlush).toHaveBeenCalledTimes(1);
  });

  it("registers one flush for several records in one request", async () => {
    const inner = fakeInner();
    const processor = new RequestFlushProcessor(inner);

    processor.onEmit(record);
    processor.onEmit(record);
    processor.onEmit(record);

    expect(inner.onEmit).toHaveBeenCalledTimes(3);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await registeredFlush();
    expect(inner.forceFlush).toHaveBeenCalledTimes(1);
  });

  it("registers a new flush for a record written after the last one ran", async () => {
    const inner = fakeInner();
    const processor = new RequestFlushProcessor(inner);

    processor.onEmit(record);
    await registeredFlush(0);
    processor.onEmit(record);

    expect(waitUntil).toHaveBeenCalledTimes(2);
    await registeredFlush(1);
    expect(inner.forceFlush).toHaveBeenCalledTimes(2);
  });

  // The batch processor returns at once from a flush that overlaps another,
  // so the second request's waitUntil would end before its record left.
  it("starts a flush only after the one before it finished", async () => {
    let finishFirst = (): void => undefined;
    const inner = fakeInner(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );
    const processor = new RequestFlushProcessor(inner);

    processor.onEmit(record);
    await vi.waitFor(() => expect(inner.forceFlush).toHaveBeenCalledTimes(1));
    processor.onEmit(record);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(inner.forceFlush).toHaveBeenCalledTimes(1);

    inner.forceFlush.mockResolvedValue(undefined);
    finishFirst();
    await registeredFlush(1);
    expect(inner.forceFlush).toHaveBeenCalledTimes(2);
  });

  it("reports a failed flush through diag and settles the request's wait", async () => {
    const error = new Error("exporter unreachable");
    vi.spyOn(diag, "error").mockImplementation(() => undefined);
    const processor = new RequestFlushProcessor(
      fakeInner(() => Promise.reject(error)),
    );

    processor.onEmit(record);

    await expect(registeredFlush()).resolves.toBeUndefined();
    expect(diag.error).toHaveBeenCalledWith(
      "log flush after request failed",
      error,
    );
  });

  it("delegates forceFlush and shutdown to the wrapped processor", async () => {
    const inner = fakeInner();
    const processor = new RequestFlushProcessor(inner);

    await processor.forceFlush();
    await processor.shutdown();

    expect(inner.forceFlush).toHaveBeenCalledTimes(1);
    expect(inner.shutdown).toHaveBeenCalledTimes(1);
  });

  // Against the SDK's own batch processor, with its one-second timer never
  // given the chance to fire: the request's wait ends only once the record
  // reached the exporter.
  it("exports a batched record before the request's wait ends", async () => {
    const exporter = new InMemoryLogRecordExporter();
    const provider = new LoggerProvider({
      processors: [
        new RequestFlushProcessor(new BatchLogRecordProcessor({ exporter })),
      ],
    });

    provider.getLogger("test").emit({ body: "rate_limit_rejected" });
    expect(exporter.getFinishedLogRecords()).toHaveLength(0);
    await registeredFlush();

    expect(
      exporter.getFinishedLogRecords().map((exported) => exported.body),
    ).toEqual(["rate_limit_rejected"]);
    await provider.shutdown();
  });

  it("works outside a Vercel request, where waitUntil does nothing", async () => {
    const exporter = new InMemoryLogRecordExporter();
    const provider = new LoggerProvider({
      processors: [
        new RequestFlushProcessor(new BatchLogRecordProcessor({ exporter })),
      ],
    });

    expect(() =>
      provider.getLogger("test").emit({ body: "local dev" }),
    ).not.toThrow();
    await vi.waitFor(() =>
      expect(exporter.getFinishedLogRecords()).toHaveLength(1),
    );
    await provider.shutdown();
  });
});
