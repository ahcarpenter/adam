import type { Context } from "@opentelemetry/api";
import { diag } from "@opentelemetry/api";
import type {
  LogRecordProcessor,
  ReadWriteLogRecord,
} from "@opentelemetry/sdk-logs";
import { waitUntil } from "@vercel/functions";

/**
 * Exports each record before the request that wrote it ends.
 *
 * A batch processor sends its queue when a timer fires, and that timer only
 * runs while the instance is executing. On Vercel an instance with no request
 * in flight is suspended, so a record queued late in a request waits until a
 * later request thaws the same instance, and is lost if none does before the
 * instance is recycled. Flushing under the request's `waitUntil` keeps the
 * instance running until the export returns, after the response is sent.
 *
 * The flush runs a macrotask after the first record, so every record the
 * request writes in the same turn of the event loop goes out in one export.
 * Records that arrive while a flush is pending ride on it, so a request
 * registers at most one `waitUntil`, and a concurrent request on the same
 * instance is covered by the flush already kept alive. Flushes run one after
 * another: the batch processor returns at once from a flush that overlaps
 * another, which would end a request's `waitUntil` before its record left.
 *
 * Outside a Vercel request `waitUntil` does nothing and the flush still runs,
 * so local dev and tests export the same way, only sooner than the timer.
 */
export class RequestFlushProcessor implements LogRecordProcessor {
  private flushPending = false;
  private lastFlush: Promise<void> = Promise.resolve();

  constructor(private readonly inner: LogRecordProcessor) {}

  onEmit(logRecord: ReadWriteLogRecord, context?: Context): void {
    this.inner.onEmit(logRecord, context);
    if (this.flushPending) return;
    this.flushPending = true;
    waitUntil(this.flushAfterThisTurn());
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  private flushAfterThisTurn(): Promise<void> {
    const previous = this.lastFlush;
    const flush = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => {
        // Records emitted from here on schedule the next flush, which waits
        // for this one.
        this.flushPending = false;
        return previous;
      })
      .then(() => this.inner.forceFlush())
      .catch((error: unknown) => {
        diag.error("log flush after request failed", error);
      });
    this.lastFlush = flush;
    return flush;
  }
}
