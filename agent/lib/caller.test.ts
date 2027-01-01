import type { SessionAuth } from "eve/context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validEnv } from "#lib/env.fixtures";
import { identifiedCaller, offeredToIdentifiedCallers } from "./caller";

// The principal eve's none() returns for every caller it accepts.
const anonymous = {
  attributes: {},
  authenticator: "none",
  principalId: "anonymous",
  principalType: "anonymous",
};

const user = {
  attributes: {},
  authenticator: "vercel-sign-in",
  principalId: "https://vercel.com:user_1",
  principalType: "user",
};

describe("identifiedCaller", () => {
  it("is the caller of the active turn", () => {
    expect(identifiedCaller({ current: user, initiator: user })).toBe(user);
  });

  it("is a named caller following up on an anonymous session", () => {
    expect(identifiedCaller({ current: user, initiator: anonymous })).toBe(
      user,
    );
  });

  it("is the initiator when the turn has no caller of its own", () => {
    expect(identifiedCaller({ current: null, initiator: user })).toBe(user);
  });

  // Not anonymous, so identified: these principals are shared by design of
  // the authenticator that issues them, and every one of them has been let
  // in by something other than none().
  it.each(["service", "runtime", "local-dev"])(
    "is a %s principal",
    (principalType) => {
      const caller = { ...user, principalType };

      expect(identifiedCaller({ current: caller, initiator: caller })).toBe(
        caller,
      );
    },
  );

  describe("is nobody", () => {
    it("for an anonymous caller", () => {
      expect(
        identifiedCaller({ current: anonymous, initiator: anonymous }),
      ).toBeNull();
    });

    // On a session that predates recorded members, eve does not enforce
    // ownership: knowing a session id must not be enough to act as the user
    // who started it.
    it("for an anonymous follow-up on a named user's session", () => {
      expect(
        identifiedCaller({ current: anonymous, initiator: user }),
      ).toBeNull();
    });

    it("for a callerless turn on an anonymous session", () => {
      expect(
        identifiedCaller({ current: null, initiator: anonymous }),
      ).toBeNull();
    });

    it("for a session with no caller at all", () => {
      expect(identifiedCaller({ current: null, initiator: null })).toBeNull();
    });
  });
});

describe("offeredToIdentifiedCallers", () => {
  const tool = { description: "A tool.", inputSchema: {} };

  // eve keeps a defineDynamic() resolver under this registered symbol, so
  // that separately bundled copies of eve can read each other's definitions;
  // calling it is what eve does before every model call.
  const resolver: unique symbol = Symbol.for("eve.dynamic");
  type Resolver = {
    [resolver](ctx: { session: { auth: SessionAuth } }): unknown;
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(validEnv)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is the tool itself on a deployment closed to anonymous callers", () => {
    vi.stubEnv("ALLOW_ANONYMOUS_ACCESS", "false");

    expect(offeredToIdentifiedCallers(tool)).toBe(tool);
  });

  describe("on a deployment open to anonymous callers", () => {
    const offer = (auth: SessionAuth) =>
      (offeredToIdentifiedCallers(tool) as unknown as Resolver)[resolver]({
        session: { auth },
      });

    beforeEach(() => {
      vi.stubEnv("ALLOW_ANONYMOUS_ACCESS", "true");
    });

    it("is a resolver rather than the tool", () => {
      expect(offeredToIdentifiedCallers(tool)).not.toBe(tool);
    });

    it("offers the tool to an identified caller", () => {
      expect(offer({ current: user, initiator: user })).toBe(tool);
    });

    it("offers nothing to an anonymous caller", () => {
      expect(offer({ current: anonymous, initiator: anonymous })).toBeNull();
    });

    // The same rule as identifiedCaller: a session id is not an identity.
    it("offers nothing to an anonymous follow-up on a named user's session", () => {
      expect(offer({ current: anonymous, initiator: user })).toBeNull();
    });
  });
});
