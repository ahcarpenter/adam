import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { stampAccessSetting } from "#lib/access-stamp";
import { type Compile, isolatedBuild } from "#scripts/isolated-build";

// `pnpm build`. Read scripts/isolated-build.ts for why it builds from a copy.

const projectRoot = process.cwd();
const args = process.argv.slice(2);

// Started through Node, as scripts/connect.ts does: Windows cannot run the
// shell script in node_modules/.bin.
const eve = join(
  dirname(createRequire(import.meta.url).resolve("eve/package.json")),
  "bin/eve.js",
);

const eveBuild: Compile = (directory, buildArgs) =>
  new Promise((done, fail) => {
    spawn(process.execPath, [eve, "build", ...buildArgs], {
      cwd: directory,
      stdio: "inherit",
    })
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
