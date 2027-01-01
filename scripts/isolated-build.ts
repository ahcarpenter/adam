import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stampAccessSetting } from "#lib/access-stamp";

// Each build gets its own copy of the project, as each build on Vercel gets its
// own machine, so builds that overlap cannot change each other's files. The
// channel's record of the anonymous-access setting is one of those files
// (agent/lib/access-stamp.ts). The setting is read at build start: from the
// environment this process was started with, and from the .env files copied
// here. Copying holds a lock, so one build reads at a time; compiling does not,
// so builds run side by side.

export type Compile = (
  directory: string,
  args: readonly string[],
) => Promise<void>;

const COPIES = join(".eve", "build-copies");
const LOCK = join(".eve", "build.lock");
// What a build makes or does not read. node_modules is found from the copy by
// Node's own upward search.
const NOT_COPIED = new Set([
  ".eve",
  ".git",
  ".output",
  ".vercel",
  "coverage",
  "dist",
  "node_modules",
]);

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function tryLock(lock: string): boolean {
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
  writeFileSync(join(lock, "pid"), String(process.pid));
  return true;
}

// The owner, or null in the moment between taking the lock and naming itself.
function lockOwner(lock: string): number | null {
  try {
    return Number(readFileSync(join(lock, "pid"), "utf8")) || null;
  } catch {
    return null;
  }
}

// Runs `critical` while no other build of this project is inside it. A lock
// left by a killed build is reported rather than taken over: two waiting builds
// could otherwise both take it.
async function withLock<T>(
  root: string,
  waitMs: number,
  critical: () => T,
): Promise<T> {
  const lock = join(root, LOCK);
  mkdirSync(join(root, ".eve"), { recursive: true });
  const deadline = Date.now() + waitMs;
  while (!tryLock(lock)) {
    const owner = lockOwner(lock);
    if (owner !== null && !isRunning(owner)) {
      throw new Error(
        `A build that is no longer running left ${lock}. Delete it and build again.`,
      );
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for another build to release ${lock}.`,
      );
    }
    await sleep(50);
  }
  try {
    return critical();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// A copy holds the project's .env files, so one left by a killed build is
// removed by the next. Each is named for the process that made it.
function removeAbandonedCopies(copies: string): void {
  if (!existsSync(copies)) return;
  for (const name of readdirSync(copies)) {
    if (!isRunning(Number.parseInt(name, 10))) {
      rmSync(join(copies, name), { recursive: true, force: true });
    }
  }
}

function copyProject(root: string, copy: string): void {
  mkdirSync(copy, { recursive: true });
  for (const name of readdirSync(root)) {
    if (NOT_COPIED.has(name)) continue;
    cpSync(join(root, name), join(copy, name), {
      recursive: true,
      filter: (source) =>
        !source.endsWith("node_modules") &&
        !source.endsWith("access-stamp.generated.ts"),
    });
  }
}

// eve saves the gateway's model list here and builds from the saved one when it
// cannot download it, so every copy shares the project's. The link is a
// junction on Windows, which needs no extra rights.
function shareModelCatalog(root: string, copy: string): void {
  const cache = join(root, ".eve", "cache");
  mkdirSync(cache, { recursive: true });
  mkdirSync(join(copy, ".eve"), { recursive: true });
  symlinkSync(cache, join(copy, ".eve", "cache"), "junction");
}

// eve's key for a project's local sandboxes, which it writes into the output.
function sandboxScope(appRoot: string): string {
  return createHash("sha256").update(appRoot).digest("hex").slice(0, 16);
}

// eve writes the directory it built in into its output, as text. Point it back
// at the project, which is where the published output is started from.
function relocate(
  output: string,
  root: string,
  copy: string,
  id: string,
): void {
  // A separator is "/" or, on Windows, backslashes: one, or more where eve
  // wrote the path inside a string.
  const separator = String.raw`(?:/|\\+)`;
  const directory = [String.raw`\.eve`, "build-copies", id].join(separator);
  const inPath = new RegExp(
    `${separator}${directory}|${directory}${separator}`,
    "g",
  );
  for (const entry of readdirSync(output, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const bytes = readFileSync(path);
    if (!bytes.includes(id) && !bytes.includes(sandboxScope(copy))) continue;
    const text = bytes
      .toString("utf8")
      .replace(inPath, "")
      .replaceAll(sandboxScope(copy), sandboxScope(root));
    if (text.includes(id)) {
      throw new Error(
        `${path} still names this build's temporary copy; nothing was published.`,
      );
    }
    writeFileSync(path, text);
  }
}

// `--profile <path>` is read from the copy, so a relative path is made absolute.
function fromRoot(args: readonly string[], root: string): string[] {
  return args.map((arg, index) =>
    args[index - 1] === "--profile" ? resolve(root, arg) : arg,
  );
}

export async function isolatedBuild({
  projectRoot,
  args,
  compile,
  lockWaitMs = 60_000,
}: {
  projectRoot: string;
  args: readonly string[];
  compile: Compile;
  lockWaitMs?: number;
}): Promise<void> {
  // The build reports its directory with links resolved.
  const root = realpathSync(projectRoot);
  const id = `${process.pid}-${randomUUID()}`;
  const copies = join(root, COPIES);
  const copy = join(copies, id);
  try {
    await withLock(root, lockWaitMs, () => {
      removeAbandonedCopies(copies);
      copyProject(root, copy);
      stampAccessSetting(null, copy);
      shareModelCatalog(root, copy);
    });
    await compile(copy, fromRoot(args, root));
    const output = join(copy, ".output");
    relocate(output, root, copy, id);
    // The lock again, so two builds finishing together publish one whole
    // output: the later one.
    await withLock(root, lockWaitMs, () => {
      // A full build prepares local sandbox templates beside its sources.
      const templates = join(copy, ".eve", "sandbox-cache");
      if (existsSync(templates)) {
        cpSync(templates, join(root, ".eve", "sandbox-cache"), {
          recursive: true,
        });
      }
      rmSync(join(root, ".output"), { recursive: true, force: true });
      renameSync(output, join(root, ".output"));
    });
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
