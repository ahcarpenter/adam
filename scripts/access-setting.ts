import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseEnv } from "node:util";

// The environment scripts/eve.ts starts eve in: the anonymous-access setting,
// read once at start, and the resolution condition that bundles the matching
// constant (agent/lib/access-guard.ts). Reading holds a lock, so one build of
// this project reads at a time; eve then runs without it.

const SETTING = "ALLOW_ANONYMOUS_ACCESS";
const CONDITION = "--conditions=adam-anonymous";
const LOCK = join(".eve", "build.lock");
// The files eve reads, first match winning, after the process's own variables.
const ENV_FILES = [
  ".env.development.local",
  ".env.local",
  ".env.development",
  ".env",
];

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
        `Timed out waiting for ${lock}. If no other build is running, delete it and build again.`,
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

function readSetting(root: string, env: NodeJS.ProcessEnv): string {
  if (env[SETTING] !== undefined) return env[SETTING];
  for (const name of ENV_FILES) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const value = parseEnv(readFileSync(path, "utf8"))[SETTING];
    if (value !== undefined) return value;
  }
  return "false";
}

// `env` with the setting as given and the condition that goes with it. Setting
// the value in the environment keeps eve from reading it again from a
// file that has changed since. A value eve rejects is passed on for it to say so.
export function withBuildAccess(
  env: NodeJS.ProcessEnv,
  setting: string,
): NodeJS.ProcessEnv {
  const options = [env.NODE_OPTIONS, setting === "true" ? CONDITION : ""];
  return {
    ...env,
    [SETTING]: setting,
    NODE_OPTIONS: options.filter(Boolean).join(" "),
  };
}

export async function eveEnvironment({
  projectRoot,
  env,
  lockWaitMs = 60_000,
}: {
  projectRoot: string;
  env: NodeJS.ProcessEnv;
  lockWaitMs?: number;
}): Promise<NodeJS.ProcessEnv> {
  const setting = await withLock(projectRoot, lockWaitMs, () =>
    readSetting(projectRoot, env),
  );
  return withBuildAccess(env, setting);
}
