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

// A Ctrl-C reaches eve too; wait for it to stop.
process.on("SIGINT", () => {});

try {
  const env = await eveEnvironment({
    projectRoot: process.cwd(),
    env: process.env,
  });
  process.exitCode = await new Promise<number>((done, fail) => {
    spawn(process.execPath, [eve, ...process.argv.slice(2)], {
      env,
      stdio: "inherit",
    })
      .on("error", fail)
      .on("exit", (code) => done(code ?? 1));
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
