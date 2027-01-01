import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Compile, isolatedBuild } from "./isolated-build";

const NO_PROCESS = 999_999;
const roots: string[] = [];

function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "isolated-build-")));
  roots.push(root);
  mkdirSync(join(root, "agent"));
  writeFileSync(join(root, "agent", "agent.ts"), "");
  return root;
}

function scope(appRoot: string): string {
  return createHash("sha256").update(appRoot).digest("hex").slice(0, 16);
}

// What eve leaves in its output: the directory it built in and that
// directory's sandbox key.
function writeOutput(directory: string, setting: string): void {
  mkdirSync(join(directory, ".output"), { recursive: true });
  writeFileSync(
    join(directory, ".output", "index.mjs"),
    JSON.stringify({ setting, appRoot: directory, scope: scope(directory) }),
  );
}

const compileAtOnce: Compile = async (directory) => writeOutput(directory, "");

function published(root: string): unknown {
  return JSON.parse(readFileSync(join(root, ".output", "index.mjs"), "utf8"));
}

// Every way to order the steps of builds that take `steps` steps each, as the
// list of which build moves next.
function orders(builds: number, steps: number): number[][] {
  const walk = (left: number[]): number[][] => {
    if (left.every((count) => count === 0)) return [[]];
    return left.flatMap((count, build) =>
      count === 0
        ? []
        : walk(left.map((other, i) => (i === build ? other - 1 : other))).map(
            (rest) => [build, ...rest],
          ),
    );
  };
  return walk(Array.from({ length: builds }, () => steps));
}

// A promise and the function that settles it.
function gate(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// A build held between its three steps: starting (which reads the setting),
// saving the setting as eve's compiler does, and bundling what was saved.
function heldBuild(root: string, setting: string) {
  const save = gate();
  const saved = gate();
  const bundle = gate();
  let done = Promise.resolve();
  const compile: Compile = async (directory) => {
    const stamp = join(directory, "agent", "stamp");
    await save.promise;
    writeFileSync(stamp, readFileSync(join(directory, ".env"), "utf8"));
    saved.resolve();
    await bundle.promise;
    writeOutput(directory, readFileSync(stamp, "utf8"));
  };
  return [
    async () => {
      writeFileSync(join(root, ".env"), setting);
      done = isolatedBuild({ projectRoot: root, args: [], compile });
    },
    async () => {
      save.resolve();
      // A failed build surfaces here rather than as a timeout.
      await Promise.race([saved.promise, done]);
    },
    async () => {
      bundle.resolve();
      await done;
      expect(published(root)).toEqual({
        setting,
        appRoot: root,
        scope: scope(root),
      });
    },
  ];
}

// Takes the lock as another running build would, and answers its release.
function holdLock(root: string): () => void {
  const lock = join(root, ".eve", "build.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "pid"), String(process.pid));
  return () => rmSync(lock, { recursive: true });
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("isolatedBuild", () => {
  it("publishes each build with the setting it read at start, in every order of two builds", async () => {
    const all = orders(2, 3);
    expect(all).toHaveLength(20);
    const root = project();
    for (const settings of [
      ["true", "true"],
      ["true", "false"],
      ["false", "true"],
      ["false", "false"],
    ]) {
      for (const order of all) {
        const builds = settings.map((setting) => heldBuild(root, setting));
        for (const build of order) await builds[build]?.shift()?.();
      }
    }
  }, 60_000);

  it("reads only after another build has finished reading", async () => {
    const root = project();
    writeFileSync(join(root, ".env"), "before");
    const release = holdLock(root);
    const compile = vi.fn<Compile>(async (directory) =>
      writeOutput(directory, readFileSync(join(directory, ".env"), "utf8")),
    );

    const build = isolatedBuild({ projectRoot: root, args: [], compile });
    await sleep(150);
    writeFileSync(join(root, ".env"), "after");
    release();
    await build;

    expect(published(root)).toMatchObject({ setting: "after" });
    expect(existsSync(join(root, ".eve", "build.lock"))).toBe(false);
  });

  it("publishes only once another build has let go of the lock", async () => {
    const root = project();
    mkdirSync(join(root, ".output"));
    writeFileSync(join(root, ".output", "index.mjs"), '"previous"');
    let release = (): void => {};
    const compile: Compile = async (directory) => {
      release = holdLock(root);
      writeOutput(directory, "next");
    };

    const build = isolatedBuild({ projectRoot: root, args: [], compile });
    await sleep(150);
    expect(published(root)).toBe("previous");
    release();
    await build;

    expect(published(root)).toMatchObject({ setting: "next" });
  });

  it.each([
    [String(NO_PROCESS), 60_000, /no longer running/],
    [String(process.pid), 0, /Timed out/],
  ])("refuses a lock held by process %s", async (pid, lockWaitMs, error) => {
    const root = project();
    mkdirSync(join(root, ".eve", "build.lock"), { recursive: true });
    writeFileSync(join(root, ".eve", "build.lock", "pid"), pid);

    await expect(
      isolatedBuild({
        projectRoot: root,
        args: [],
        compile: compileAtOnce,
        lockWaitMs,
      }),
    ).rejects.toThrow(error);
  });

  it("leaves no copy behind, its own or a killed build's", async () => {
    const root = project();
    const copies = join(root, ".eve", "build-copies");
    mkdirSync(join(copies, `${NO_PROCESS}-old`), { recursive: true });

    await expect(
      isolatedBuild({
        projectRoot: root,
        args: [],
        compile: async () => {
          throw new Error("compile failed");
        },
      }),
    ).rejects.toThrow("compile failed");

    expect(readdirSync(copies)).toEqual([]);
  });

  it("publishes nothing that still names the copy", async () => {
    const root = project();
    const compile: Compile = async (directory) => {
      writeOutput(directory, "");
      writeFileSync(
        join(directory, ".output", "other"),
        directory.split("/").at(-1) ?? "",
      );
    };

    await expect(
      isolatedBuild({ projectRoot: root, args: [], compile }),
    ).rejects.toThrow("nothing was published");
    expect(existsSync(join(root, ".output"))).toBe(false);
  });

  it("keeps sandbox templates and reads a profile path from the project", async () => {
    const root = project();
    const compile = vi.fn<Compile>(async (directory) => {
      writeOutput(directory, "");
      const templates = join(directory, ".eve", "sandbox-cache");
      mkdirSync(templates, { recursive: true });
      writeFileSync(join(templates, "template"), "");
    });

    await isolatedBuild({
      projectRoot: root,
      args: ["--profile", "profile.json"],
      compile,
    });

    expect(compile.mock.calls[0]?.[1]).toEqual([
      "--profile",
      join(root, "profile.json"),
    ]);
    expect(existsSync(join(root, ".eve", "sandbox-cache", "template"))).toBe(
      true,
    );
  });

  it("gives each copy the project's saved model list", async () => {
    const root = project();
    const cache = join(root, ".eve", "cache");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "model-catalog.json"), "saved");
    const compile: Compile = async (directory) =>
      writeOutput(
        directory,
        readFileSync(
          join(directory, ".eve", "cache", "model-catalog.json"),
          "utf8",
        ),
      );

    await isolatedBuild({ projectRoot: root, args: [], compile });

    expect(published(root)).toMatchObject({ setting: "saved" });
    expect(readdirSync(cache)).toEqual(["model-catalog.json"]);
  });

  it("points Windows paths back at the project", async () => {
    const root = project();
    const compile: Compile = async (directory) => {
      writeOutput(directory, "");
      const id = directory.split("/").at(-1) ?? "";
      const path = ["C:", "app", ".eve", "build-copies", id, "agent"];
      writeFileSync(
        join(directory, ".output", "paths"),
        [path.join("\\"), path.join("\\\\")].join(" "),
      );
    };

    await isolatedBuild({ projectRoot: root, args: [], compile });

    expect(readFileSync(join(root, ".output", "paths"), "utf8")).toBe(
      "C:\\app\\agent C:\\\\app\\\\agent",
    );
  });
});
