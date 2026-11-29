import { type ChildProcess, execFile, spawn } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const appRoot = fileURLToPath(new URL("../..", import.meta.url));
const eve = join(
  dirname(createRequire(import.meta.url).resolve("eve/package.json")),
  "bin/eve.js",
);

/** An import specifier for one of adam's own files, as source text. */
export const adamFile = (path: string) => JSON.stringify(join(appRoot, path));

/**
 * The source of one of adam's own files, for a file eve reads itself rather
 * than through a re-export, such as an extension mount: eve finds the
 * package a mount mounts by reading its imports. Its `#` imports are
 * pointed at adam's files, which is how adam's package.json maps them.
 */
export async function adamSource(path: string): Promise<string> {
  const source = await readFile(join(appRoot, path), "utf8");
  return source.replaceAll(
    /from "#([^"]+)"/g,
    (_, file: string) => `from ${adamFile(`agent/${file}.ts`)}`,
  );
}

/** A scratch app's server, built and started. */
export interface ScratchApp {
  host: string;
  /** Everything the server has printed. */
  log: () => string;
  stop: () => Promise<void>;
}

const roots: string[] = [];

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/**
 * Writes a scratch eve app, builds it and starts the built output, the way
 * a deployment is built and then run: `eve build`, then `eve start`, each
 * in its own environment. Resolves once the server is listening. eve
 * prints that line itself; the health route is not asked, because some
 * servers a test starts are meant to be broken.
 *
 * A test that runs eve itself needs an app of its own, because the model
 * is part of agent/agent.ts and cannot be swapped from outside. `files`
 * maps each of the app's paths to its source; a file imports adam's own
 * from where they are with adamFile(). The app shares adam's node_modules,
 * so it builds against the same packages.
 *
 * Compile only: a sandbox is prepared on a real build, and a scratch app
 * runs no sandbox tool.
 */
export async function deployScratchApp(input: {
  /** Names the app's package and directory. */
  name: string;
  files: Record<string, string>;
  built: NodeJS.ProcessEnv;
  started: NodeJS.ProcessEnv;
}): Promise<ScratchApp> {
  const root = await mkdtemp(join(tmpdir(), `adam-${input.name}-`));
  roots.push(root);
  await symlink(join(appRoot, "node_modules"), join(root, "node_modules"));
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({
      name: `adam-${input.name}-test`,
      private: true,
      type: "module",
      dependencies: { eve: "*" },
    }),
  );
  for (const [path, source] of Object.entries(input.files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), source);
  }
  await promisify(execFile)(
    process.execPath,
    [eve, "build", "--skip-sandbox-prewarm"],
    { cwd: root, env: input.built },
  );

  const port = await freePort();
  const server: ChildProcess = spawn(
    process.execPath,
    [eve, "start", "--host", "127.0.0.1", "--port", String(port)],
    { cwd: root, env: input.started, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream?.on("data", (chunk) => {
      log += String(chunk);
    });
  }
  const deadline = Date.now() + 90_000;
  while (!log.includes("server listening at")) {
    if (server.exitCode !== null || Date.now() > deadline) {
      server.kill();
      throw new Error(`eve did not start:\n${log}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    host: `http://127.0.0.1:${port}`,
    log: () => log,
    stop: async () => {
      if (server.exitCode !== null) return;
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await exited;
    },
  };
}

/** Deletes every scratch app deployScratchApp wrote in this process. */
export async function removeScratchApps(): Promise<void> {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
}
