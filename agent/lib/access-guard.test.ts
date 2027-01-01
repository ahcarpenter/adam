import { describe, expect, it } from "vitest";
import { BUILT_ALLOW_ANONYMOUS_ACCESS as closed } from "./access-closed";
import { assertBuildAccess } from "./access-guard";
import { BUILT_ALLOW_ANONYMOUS_ACCESS as open } from "./access-open";

describe("the constants a build chooses between", () => {
  it("holds the setting each file is named for", () => {
    expect({ open, closed }).toEqual({ open: true, closed: false });
  });
});

describe("assertBuildAccess", () => {
  it.each([
    { setting: false, built: false },
    { setting: true, built: true },
  ])(
    "lets a build with constant $built compile the setting $setting",
    ({ setting, built }) => {
      expect(() => assertBuildAccess(setting, built)).not.toThrow();
    },
  );

  // The second pair is the dangerous one: eve's default tools compiled in, and
  // a channel that would serve them to anonymous callers.
  it.each([
    { setting: true, built: false },
    { setting: false, built: true },
  ])(
    "stops a build with constant $built on the setting $setting",
    ({ setting, built }) => {
      expect(() => assertBuildAccess(setting, built)).toThrow(
        `is ${setting}, but eve was started for a build with it ${built}`,
      );
    },
  );
});
