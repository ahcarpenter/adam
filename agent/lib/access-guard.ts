import { type AuthFn, HttpError } from "eve/channels/auth";
import { BUILT_ALLOW_ANONYMOUS_ACCESS } from "#build-access";

// A build holds the anonymous-access setting it was made with as a constant:
// package.json's "#build-access" import picks access-open.ts under the
// "adam-anonymous" resolution condition and access-closed.ts otherwise, and
// scripts/eve.ts passes that condition to eve. Each build has its own constant,
// so builds that run at once cannot change one another's.

// agent/agent.ts calls this when eve compiles the agent, so the tool set is
// never built from a setting the constant disagrees with.
export function assertBuildAccess(
  allowAnonymous: boolean,
  built: boolean = BUILT_ALLOW_ANONYMOUS_ACCESS,
): void {
  if (allowAnonymous === built) return;
  throw new Error(
    `ALLOW_ANONYMOUS_ACCESS is ${allowAnonymous}, but eve was started for a build with it ${built}. Use pnpm build, pnpm dev or pnpm eval, which pass the setting to eve; restart pnpm dev after changing it.`,
  );
}

// Throws before any other auth entry runs, for every caller and every route
// that needs one, so no session is created or turn run when this process was
// started with another value than the one it was built with.
export function refuseMismatchedAccess(
  env: { readonly ALLOW_ANONYMOUS_ACCESS: boolean },
  built: boolean = BUILT_ALLOW_ANONYMOUS_ACCESS,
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
