import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { eveEnvironment } from "#scripts/access-setting";

// `pnpm build`, `pnpm dev` and `pnpm eval`: eve, started with the environment
// scripts/access-setting.ts reads. Vercel runs `pnpm build` too.

// Started through Node, as scripts/connect.ts does: Windows cannot run the
// shell script in node_modules/.bin.
const eve = join(
  dirname(createRequire(import.meta.url).resolve("eve/package.json")),
  "bin/eve.js",
);

try {
  const env = await eveEnvironment({
    projectRoot: process.cwd(),
    env: process.env,
  });
  process.exitCode = await new Promise<number>((done, fail) => {
    const child = spawn(process.execPath, [eve, ...process.argv.slice(2)], {
      env,
      stdio: "inherit",
    })
      .on("error", fail)
      .on("exit", (code) => done(code ?? 1));
    // A Ctrl-C reaches eve too; wait for it to stop. A stop sent to this
    // script alone, such as by a process manager, is passed on to it. Until
    // here, while waiting for the lock, either one ends the script.
    process.on("SIGINT", () => {});
    for (const signal of ["SIGTERM", "SIGHUP"] as const) {
      process.on(signal, () => child.kill(signal));
    }
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
