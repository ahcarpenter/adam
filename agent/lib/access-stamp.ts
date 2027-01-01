import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AuthFn, HttpError } from "eve/channels/auth";

// The build records the anonymous-access setting it was built with, and the
// channel refuses every request when this process was started with another
// value. eve evaluates agent/agent.ts at build time from a cached copy of the
// project, so the record is written to the directory `eve build` runs in, and
// bundled into the channel after this runs. `pnpm build` runs it in a copy of
// its own (scripts/isolated-build.ts), and first writes null there: eve bundles
// the channel once before it evaluates agent.ts, which needs the file to exist.
export function stampAccessSetting(
  allowAnonymous: boolean | null,
  appRoot: string = process.cwd(),
): void {
  mkdirSync(join(appRoot, "agent/lib"), { recursive: true });
  writeFileSync(
    join(appRoot, "agent/lib/access-stamp.generated.ts"),
    `// Written by the build from ALLOW_ANONYMOUS_ACCESS. Do not edit.\nexport const BUILT_ALLOW_ANONYMOUS_ACCESS: boolean | null = ${allowAnonymous};\n`,
  );
}

// Throws before any other auth entry runs, for every caller and every route
// that needs one, so no session is created or turn run under a mismatch. A
// build with no record (null) refuses everything.
export function refuseMismatchedAccess(
  built: boolean | null,
  env: { readonly ALLOW_ANONYMOUS_ACCESS: boolean },
): AuthFn<Request> {
  return () => {
    if (env.ALLOW_ANONYMOUS_ACCESS === built) return null;
    throw new HttpError(500, {
      code: "access_setting_mismatch",
      message:
        "ALLOW_ANONYMOUS_ACCESS differs from the value this build was made with.",
    });
  };
}
