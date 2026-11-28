import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validEnv } from "./env.fixtures";

// The client is the network boundary, and constructing a real one would
// install process-wide exception listeners in the test runner. Mocking it
// still shows exactly what the client is built with.
const shutdown = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const posthog = vi.hoisted(() =>
  vi.fn(function PostHog() {
    return { shutdown };
  }),
);
vi.mock("posthog-node", () => ({ PostHog: posthog }));

/**
 * Values are `string | undefined` so a case can remove a variable;
 * `process.env` still holds whatever the shell exported.
 */
async function loadErrorTracking(
  env: Record<string, string | undefined> = validEnv,
) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return await import("./error-tracking");
}

/** What a new process looks like: Error Tracking not started yet. */
function freshProcess() {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("adam.once-per-process.error-tracking")
  ];
}

describe("ensureErrorTracking", () => {
  beforeEach(() => {
    freshProcess();
    posthog.mockClear();
    shutdown.mockClear();
  });

  afterEach(() => {
    process.removeAllListeners("beforeExit");
    vi.unstubAllEnvs();
  });

  it("starts exception autocapture against the validated project and host", async () => {
    const { ensureErrorTracking } = await loadErrorTracking({
      ...validEnv,
      POSTHOG_HOST: "https://eu.i.posthog.com",
    });
    ensureErrorTracking();

    expect(posthog).toHaveBeenCalledWith("phc_token", {
      host: "https://eu.i.posthog.com",
      enableExceptionAutocapture: true,
    });
  });

  it("takes the Marketplace names when only those are set", async () => {
    const { ensureErrorTracking } = await loadErrorTracking({
      ...validEnv,
      POSTHOG_PROJECT_TOKEN: undefined,
      POSTHOG_HOST: undefined,
      NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "phc_marketplace",
      NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
    });
    ensureErrorTracking();

    expect(posthog).toHaveBeenCalledWith("phc_marketplace", {
      host: "https://eu.i.posthog.com",
      enableExceptionAutocapture: true,
    });
  });

  // eve can load this module twice in one process (see
  // agent/lib/process-once.ts); a second client would report every crash
  // twice.
  it("starts once per process when the module is loaded twice", async () => {
    (await loadErrorTracking()).ensureErrorTracking();
    (await loadErrorTracking()).ensureErrorTracking();

    expect(posthog).toHaveBeenCalledTimes(1);
  });

  it("drains the client's queue on an orderly exit", async () => {
    const { ensureErrorTracking } = await loadErrorTracking();
    ensureErrorTracking();
    process.emit("beforeExit", 0);

    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it("throws on an incomplete environment, and starts on a later call", async () => {
    const { ensureErrorTracking } = await loadErrorTracking({
      ...validEnv,
      POSTHOG_PROJECT_TOKEN: undefined,
    });
    expect(() => ensureErrorTracking()).toThrow(/POSTHOG_PROJECT_TOKEN/);
    expect(posthog).not.toHaveBeenCalled();

    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_token");
    ensureErrorTracking();
    expect(posthog).toHaveBeenCalledTimes(1);
  });
});
