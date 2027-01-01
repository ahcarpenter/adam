import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { eveEnvironment } from "./access-setting";

const NO_PROCESS = 999_999;
const FILES = [
  ".env.development.local",
  ".env.local",
  ".env.development",
  ".env",
];
const roots: string[] = [];

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "access-setting-"));
  roots.push(root);
  return root;
}

// Takes the lock as another build would, and answers its release. A null pid
// is the moment before that build has named itself.
function holdLock(
  root: string,
  pid: number | "" | null = process.pid,
): () => void {
  const lock = join(root, ".eve", "build.lock");
  mkdirSync(lock, { recursive: true });
  if (pid !== null) writeFileSync(join(lock, "pid"), String(pid));
  return () => rmSync(lock, { recursive: true });
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("eveEnvironment", () => {
  // The places a value can come from, most preferred first.
  const sources = ["process", ...FILES];

  it("takes the first source that has the setting, and passes the condition only when it is true", async () => {
    // Every set of sources that have it, each set with "true" in its first and
    // "false" in the rest, and the other way round.
    for (let present = 0; present < 2 ** sources.length; present++) {
      for (const first of ["true", "false"]) {
        const root = project();
        const other = first === "true" ? "false" : "true";
        const having = sources.filter((_, i) => present & (1 << i));
        // A file without the setting is read past, like a missing one.
        if (first === "true") {
          for (const name of FILES)
            writeFileSync(join(root, name), "OTHER=1\n");
        }
        const env: NodeJS.ProcessEnv = { NODE_OPTIONS: "--no-warnings" };
        for (const [i, source] of having.entries()) {
          const value = i === 0 ? first : other;
          if (source === "process") env.ALLOW_ANONYMOUS_ACCESS = value;
          else {
            writeFileSync(
              join(root, source),
              `ALLOW_ANONYMOUS_ACCESS=${value}\n`,
            );
          }
        }

        const started = await eveEnvironment({ projectRoot: root, env });

        const expected = having.length === 0 ? "false" : first;
        expect(started.ALLOW_ANONYMOUS_ACCESS).toBe(expected);
        expect(started.NODE_OPTIONS).toBe(
          expected === "true"
            ? "--no-warnings --conditions=adam-anonymous"
            : "--no-warnings",
        );
      }
    }
  });

  it("reads only after another build has finished reading", async () => {
    const root = project();
    writeFileSync(join(root, ".env"), "ALLOW_ANONYMOUS_ACCESS=false\n");
    const release = holdLock(root);

    const reading = eveEnvironment({ projectRoot: root, env: {} });
    await sleep(150);
    writeFileSync(join(root, ".env"), "ALLOW_ANONYMOUS_ACCESS=true\n");
    release();

    expect((await reading).ALLOW_ANONYMOUS_ACCESS).toBe("true");
    expect(existsSync(join(root, ".eve", "build.lock"))).toBe(false);
  });

  it.each([
    ["a build that is gone", NO_PROCESS, 60_000, /no longer running/],
    ["a running build", process.pid, 0, /Timed out/],
    ["a build yet to name itself", null, 0, /Timed out/],
    ["a build midway through naming itself", "" as const, 0, /Timed out/],
  ])("refuses a lock held by %s", async (_, pid, lockWaitMs, error) => {
    const root = project();
    holdLock(root, pid);

    await expect(
      eveEnvironment({ projectRoot: root, env: {}, lockWaitMs }),
    ).rejects.toThrow(error);
  });

  // Windows and root both write into a directory whatever its mode says.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "passes on why it could not take the lock",
    async () => {
      const root = project();
      mkdirSync(join(root, ".eve"), { mode: 0o500 });

      await expect(
        eveEnvironment({ projectRoot: root, env: {} }),
      ).rejects.toThrow("EACCES");
    },
  );
});
