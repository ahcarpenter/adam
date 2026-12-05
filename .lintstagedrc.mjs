// The pre-commit hook: gate 1 at commit (CONTRIBUTING.md, "How CI checks a
// change"). .husky/pre-commit runs these one after another, so Biome's and
// Prettier's writes land before tsc, Knip and eve read the files. It runs them
// with --hide-all, which sets unstaged edits and untracked files aside, so those
// three check the commit as staged: a staged import of a file never added fails
// here, as it would in CI. A function runs its command once for the whole
// project instead of once per file.
export default {
  "*.{ts,tsx,js,mjs,json}":
    "biome check --write --no-errors-on-unmatched --files-ignore-unknown=true",
  "*.{md,yml,yaml,css}": "prettier --write",
  "*.{ts,tsx,json}": () => ["tsc", "knip"],
  // eve's compiler catches what tsc cannot: tool discovery, extension
  // contracts and bundling. It takes about 6 seconds, so only a commit that
  // touches what it compiles waits for it.
  "{agent/**,package.json,pnpm-lock.yaml}": () => "pnpm build:check",
};
