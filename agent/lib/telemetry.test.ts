import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureErrorTracking } from "./error-tracking";
import { ensureLogger } from "./logger";
import { ensureMetrics } from "./metrics";
import { ensureTelemetry } from "./telemetry";

vi.mock("./logger", () => ({ ensureLogger: vi.fn() }));
vi.mock("./metrics", () => ({ ensureMetrics: vi.fn() }));
vi.mock("./error-tracking", () => ({ ensureErrorTracking: vi.fn() }));

describe("ensureTelemetry", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("bootstraps the logger, the meter and error tracking", () => {
    ensureTelemetry();

    expect(ensureLogger).toHaveBeenCalledOnce();
    expect(ensureMetrics).toHaveBeenCalledOnce();
    expect(ensureErrorTracking).toHaveBeenCalledOnce();
  });

  it("fails fast when a bootstrap rejects the environment", () => {
    vi.mocked(ensureLogger).mockImplementationOnce(() => {
      throw new Error("Invalid environment");
    });

    expect(() => ensureTelemetry()).toThrow("Invalid environment");
  });
});
