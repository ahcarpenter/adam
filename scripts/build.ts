import { spawn } from "node:child_process";
import { join } from "node:path";
import { stampAccessSetting } from "#lib/access-stamp";
import { type Compile, isolatedBuild } from "#scripts/isolated-build";

// `pnpm build`. Read scripts/isolated-build.ts for why it builds from a copy.

const projectRoot = process.cwd();
const args = process.argv.slice(2);

const eveBuild: Compile = (directory, buildArgs) =>
  new Promise((done, fail) => {
    spawn(
      join(projectRoot, "node_modules", ".bin", "eve"),
      ["build", ...buildArgs],
      { cwd: directory, stdio: "inherit" },
    )
      .on("error", fail)
      .on("exit", (code) =>
        code === 0 ? done() : fail(new Error(`eve build exited with ${code}`)),
      );
  });

try {
  // Vercel already gives every build its own machine.
  if (process.env.VERCEL) {
    stampAccessSetting(null, projectRoot);
    await eveBuild(projectRoot, args);
  } else {
    await isolatedBuild({ projectRoot, args, compile: eveBuild });
    console.log(`Published ${join(projectRoot, ".output")}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
