#!/usr/bin/env node
// Runs only the Playwright specs a change can affect; CI still runs every spec on
// branch pushes. --list prints the plan, --base <ref> sets the diff base, args after
// -- go to Playwright, E2E_FULL=1 runs everything. E2E_PUSH_REFS (pre-push stdin) and
// E2E_PUSH_REMOTE (its $1) limit the diff to the pushed commits.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const E2E_DIR = "e2e";
const FIXTURES_DIR = "tests/fixtures/";

// Always run when the app changes: it boots every window once.
export const BASELINE_SPECS = ["e2e/smoke.spec.ts"];

// Screenshot comparisons of the whole UI; any markup or style change can move them.
export const VISUAL_SPECS = ["e2e/visual-baselines.spec.ts"];

// Specs for paths no spec is named after. startup-fallback loads the built main
// process at runtime, so no import points at it; the startup scenario also writes
// main-window-state.json for it.
export const PATH_SPECS = [
  [
    /^src\/(i18n\/|lib\/i18n\.ts$)/,
    ["e2e/lang-check.spec.ts", "e2e/overlay-lang.spec.ts", "e2e/overlay-lang-windows.spec.ts"],
  ],
  [/^(main|services\/mainWindowState)\.ts$/, ["e2e/startup-fallback.spec.ts"]],
  // applyTheme writes the CSS variables (font size, colours) every window lays out from.
  [
    /^(src\/lib\/theme\/|src\/stores\/theme\.ts$)/,
    ["e2e/text-scale-layout.spec.ts", ...VISUAL_SPECS],
  ],
  // The bell count and the update pill live in the status bar.
  [
    /^src\/components\/StatusBar\.svelte$/,
    ["e2e/notification-history.spec.ts", "e2e/text-scale-layout.spec.ts"],
  ],
  [/^src\/(views\/StatsView\.svelte|components\/stats\/)/, ["e2e/tracking-performance.spec.ts"]],
  [
    /^src\/modals\/OrderModal\.svelte$/,
    ["e2e/order-variants.spec.ts", "e2e/order-edit-details.spec.ts"],
  ],
  [
    /^renderer\/trade-notification\./,
    [
      "e2e/overlay-placement-dialog.spec.ts",
      "e2e/overlay-customization.spec.ts",
      "e2e/overlay-lang-windows.spec.ts",
    ],
  ],
  // docs-links asserts these pages exist.
  [/^docs\/features\//, ["e2e/docs-links.spec.ts"]],
  // relic-data-update checks downloaded relic data against the bundled WFCD data, so
  // the bundle reader and the WFCD feed and config files go to it.
  [
    /^(services\/(bundledGameData|wfcd[A-Za-z]*)|config\/shared\/wfcd[A-Za-z]*)\.ts$/,
    ["e2e/relic-data-update.spec.ts"],
  ],
];

// Overlay previews are captured from these: renderer pages plus the preview loader.
const VISUAL_PATH_RE = /^(renderer\/.+\.(html|js|css)|services\/overlayPreview\.ts)$/;

// Changes here reach every window, so nothing short of the full suite covers them.
const FULL_SUITE_PATTERNS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^playwright\.config\.ts$/,
  /^src\/lib\/ipc\.ts$/,
  /^vite\.config\.mjs$/,
  /^tsconfig[^/]*\.json$/,
  /^preload[^/]*\.ts$/,
  /^src\/(App\.svelte|main\.ts|app\.css|index\.html)$/,
  /^src\/styles\//,
  /^src\/stores\/(app|data|preferences)\.ts$/,
  /^ipc\/(context|ipcSecurity|ipcValidators|preloadListeners)\.ts$/,
  /^services\/(appLifecycle|logger)\.ts$/,
  /^scripts\/(bundle-preloads\.js|hidden-desktop\.mjs|e2e-affected\.mjs)$/,
];

// Paths that ship in the app, plus test fixtures and feature docs a spec may read.
// Anything else (other docs, unit tests, the Worker, CI, other scripts) cannot
// change what e2e sees.
const APP_PATTERNS = [
  /^src\//,
  /^renderer\//,
  /^services\//,
  /^ipc\//,
  /^config\//,
  /^assets\//,
  /^resources\//,
  /^native\//,
  /^e2e\//,
  /^tests\/fixtures\//,
  /^docs\/features\//,
  /^[^/]+\.(ts|mjs|json|yaml)$/,
];

// Shortest file stem worth searching spec sources for; shorter ones match too much.
const MIN_MENTION_STEM = 6;

// If this many specs match, the selection saves little; run them all.
const FULL_SUITE_THRESHOLD = 40;

// Spec-name words too generic to tie a spec to a source file.
const STOP_WORDS = new Set([
  "spec",
  "check",
  "view",
  "views",
  "list",
  "full",
  "data",
  "update",
  "sort",
  "order",
  "settings",
  "editor",
  "editing",
  "count",
  "everything",
  "latest",
  "links",
  "fallback",
  "recovery",
  "image",
  "size",
  "drag",
  "interaction",
  "placement",
  "dialog",
  "switch",
  "panels",
  "sections",
  "summary",
  "grid",
  "performance",
  "tracking",
  "lifecycle",
  "unavailable",
  "reachable",
  "restore",
  "status",
  "history",
  "analysis",
  "analytics",
  "metadata",
  "variants",
  "details",
  "stress",
]);

function stem(word) {
  return word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

/** Lower-case words of a path: "src/components/market/OrderEditor.svelte" -> market, order, editor... */
export function pathWords(file) {
  return new Set(
    file
      .replace(/\.[^./]+$/, "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map(stem),
  );
}

/** Words of a spec name that can tie it to a source path. */
export function specKeywords(spec) {
  const name = posix.basename(spec).replace(/\.spec\.ts$/, "");
  return name
    .split("-")
    .map(stem)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

const IMPORT_RE =
  /(?:import|export)\s[^"']*?from\s+["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
const IMPORT_EXTENSIONS = ["", ".ts", ".js", ".mjs", ".cjs", ".json", "/index.ts"];
// TypeScript resolves "./x.js" to x.ts, so a specifier may name a file that is not on disk.
const TS_EXTENSION_SWAPS = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};

function importCandidates(target) {
  const candidates = IMPORT_EXTENSIONS.map((ext) => target + ext);
  const written = /\.(?:js|jsx|mjs|cjs)$/.exec(target)?.[0];
  for (const swap of TS_EXTENSION_SWAPS[written] ?? []) {
    candidates.push(target.slice(0, -written.length) + swap);
  }
  return candidates;
}

/** Repo-relative files a spec imports, followed through relative imports. */
export function importClosure(spec, readFile) {
  const seen = new Set();
  const queue = [spec];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    const source = readFile(file);
    if (source === undefined) continue;
    seen.add(file);
    if (!/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(file)) continue;
    for (const match of source.matchAll(IMPORT_RE)) {
      const target = posix.normalize(posix.join(posix.dirname(file), match[1] ?? match[2]));
      const found = importCandidates(target).find((candidate) => readFile(candidate) !== undefined);
      if (found) queue.push(found);
    }
  }
  return seen;
}

const SNAPSHOT_RE = /^e2e\/((?:[^/]+\/)*[^/]+\.spec\.ts)-snapshots\//;
const SPEC_FILE_RE = /^e2e\/(?:.+\/)?[^/]+\.spec\.ts$/;
const isTestFile = (file) => file.startsWith(`${E2E_DIR}/`) || file.startsWith(FIXTURES_DIR);
const isLoose = (file) => isTestFile(file) && !/\.spec\.ts$/.test(file);
const isDoc = (file) => file.startsWith("docs/");
const fileStem = (file) => posix.basename(file).replace(/\.[^.]*$/, "");

/**
 * Decides which specs to run for a set of changed files.
 * Returns { mode: "none" | "some" | "full", specs, reasons }.
 */
export function selectSpecs(changedFiles, specs, uncachedRead) {
  const reasons = [];
  const cache = new Map();
  const readFile = (file) => {
    if (!cache.has(file)) cache.set(file, uncachedRead(file));
    return cache.get(file);
  };
  const fullTrigger = changedFiles.find((file) => FULL_SUITE_PATTERNS.some((re) => re.test(file)));
  if (fullTrigger) {
    return { mode: "full", specs, reasons: [`${fullTrigger} affects every window`] };
  }
  const appFiles = changedFiles.filter((file) => APP_PATTERNS.some((re) => re.test(file)));
  if (appFiles.length === 0) {
    return { mode: "none", specs: [], reasons: ["no app or e2e files changed"] };
  }

  // Playwright runs every spec under e2e/, so a spec missing from the list is a stale inventory.
  const unlisted = appFiles.find(
    (file) =>
      SPEC_FILE_RE.test(file) && !specs.includes(file) && typeof readFile(file) === "string",
  );
  if (unlisted) {
    return {
      mode: "full",
      specs,
      reasons: [`${unlisted} is a spec missing from the spec list, so running everything`],
    };
  }

  const changed = new Set(appFiles);
  const covered = new Set();
  const selected = new Set();
  const add = (spec, why) => {
    if (!specs.includes(spec) || selected.has(spec)) return;
    selected.add(spec);
    reasons.push(`${spec}: ${why}`);
  };

  for (const spec of specs) {
    if (changed.has(spec)) {
      add(spec, "spec changed");
      continue;
    }
    const imported = [...importClosure(spec, readFile)].filter(
      (file) => file !== spec && changed.has(file),
    );
    if (imported.length > 0) {
      for (const file of imported) covered.add(file);
      add(spec, `imports ${imported[0]}`);
      continue;
    }
    const pathRule = PATH_SPECS.find(
      ([re, targets]) => targets.includes(spec) && appFiles.some((file) => re.test(file)),
    );
    if (pathRule) {
      const files = appFiles.filter((candidate) => pathRule[0].test(candidate));
      for (const file of files) covered.add(file);
      add(spec, `covers ${files.join(", ")}`);
      continue;
    }
    const keywords = specKeywords(spec);
    for (const file of appFiles) {
      if (isTestFile(file) || isDoc(file)) continue;
      const words = pathWords(file);
      const hit = keywords.find((word) => words.has(word));
      if (hit) {
        covered.add(file);
        add(spec, `"${hit}" matches ${file}`);
      }
    }
  }

  // Specs also reach modules by name at runtime (load("./ipc/x.js"), callMain("x")).
  for (const file of appFiles.filter((candidate) => !isDoc(candidate))) {
    const name = fileStem(file);
    if (name.length < MIN_MENTION_STEM) continue;
    for (const spec of specs) {
      if (spec === file || !(readFile(spec) ?? "").includes(name)) continue;
      covered.add(file);
      add(spec, `mentions ${name}`);
    }
  }

  // Files a spec loads by path (scenarios, snapshots, fixtures) leave no import behind.
  for (const file of appFiles.filter(
    (candidate) => isLoose(candidate) && !covered.has(candidate),
  )) {
    const snapshot = SNAPSHOT_RE.exec(file);
    const users = snapshot
      ? [`${E2E_DIR}/${snapshot[1]}`]
      : specs.filter((spec) => (readFile(spec) ?? "").includes(posix.basename(file)));
    for (const spec of users) add(spec, `${snapshot ? "snapshot" : "references"} ${file}`);
    if (users.length > 0) {
      covered.add(file);
    } else if (file.startsWith(`${E2E_DIR}/`) && !file.endsWith(".md")) {
      return {
        mode: "full",
        specs,
        reasons: [`${file} is an e2e file no spec is known to use, so running everything`],
      };
    }
  }

  const unmatched = appFiles.filter((file) => !isTestFile(file) && !covered.has(file));
  const hasAppChange = appFiles.some((file) => !file.startsWith(FIXTURES_DIR));
  if (!hasAppChange && selected.size === 0) {
    return { mode: "none", specs: [], reasons: ["changed fixtures are not used by any spec"] };
  }
  for (const spec of BASELINE_SPECS) add(spec, "baseline");
  if (appFiles.some((file) => /\.(svelte|css)$/.test(file) || VISUAL_PATH_RE.test(file))) {
    for (const spec of VISUAL_SPECS) add(spec, "markup, styles or overlay pages changed");
  }

  if (selected.size >= FULL_SUITE_THRESHOLD) {
    return { mode: "full", specs, reasons: [`${selected.size} specs matched`] };
  }
  if (unmatched.length > 0) {
    reasons.push(`no spec named after: ${unmatched.join(", ")} (CI's full run covers these)`);
  }
  return { mode: "some", specs: specs.filter((spec) => selected.has(spec)), reasons };
}

function git(...args) {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

function tryGit(...args) {
  try {
    return git(...args);
  } catch {
    return undefined;
  }
}

const ZERO_SHA = /^0+$/;

/** The main branch this checkout is closest to, so the diff holds only this branch's work. */
function nearestMainBase(head) {
  let best;
  for (const ref of git(
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/remotes",
    "refs/heads",
  ).split("\n")) {
    if (!/(^|\/)(main|master)$/.test(ref)) continue;
    const mergeBase = tryGit("merge-base", head, ref);
    if (!mergeBase) continue;
    const distance = Number(git("rev-list", "--count", `${mergeBase}..${head}`));
    if (!best || distance < best.distance) best = { ref, mergeBase, distance };
  }
  return best;
}

/** Merge base of a pushed commit and the destination remote's default branch, if known. */
function destinationMergeBase(remote, localSha) {
  for (const name of ["HEAD", "main", "master"]) {
    const ref = `refs/remotes/${remote}/${name}`;
    if (tryGit("rev-parse", "--verify", "--quiet", `${ref}^{commit}`) === undefined) continue;
    const mergeBase = tryGit("merge-base", localSha, ref);
    if (mergeBase) return mergeBase;
  }
  return undefined;
}

/**
 * Where to diff a pushed ref from: the remote tip, or for a new branch the destination's
 * default branch only. A tag push runs everything.
 */
export function pushDiffBase({
  localSha,
  remoteSha,
  remoteRef = "",
  remoteKnown,
  destinationMergeBase,
}) {
  if (remoteRef.startsWith("refs/tags/")) return { full: "tag push" };
  if (ZERO_SHA.test(remoteSha)) {
    return destinationMergeBase
      ? { from: destinationMergeBase }
      : { full: `no destination main branch found for new ref at ${localSha.slice(0, 8)}` };
  }
  return remoteKnown
    ? { from: remoteSha }
    : { full: `remote tip ${remoteSha.slice(0, 8)} is not in this clone` };
}

const lines = (output) => output.split("\n").filter(Boolean);

/** Tracked changes plus untracked files, which `git diff` leaves out. */
export function workingTreeFiles(diffOutput, untrackedOutput) {
  return [...new Set([...lines(diffOutput), ...lines(untrackedOutput)])];
}

/** Changed files and a description of the range they came from. */
function changedFiles({ base, pushRefs, pushRemote }) {
  const files = new Set();
  const ranges = [];
  const addDiff = (...args) => {
    for (const file of lines(git("diff", "--name-only", "--no-renames", ...args))) {
      files.add(file);
    }
  };
  const addWorkingTree = (from) => {
    const diff = git("diff", "--name-only", "--no-renames", from);
    const untracked = git("ls-files", "--others", "--exclude-standard");
    for (const file of workingTreeFiles(diff, untracked)) files.add(file);
  };

  const pushes = (pushRefs ?? "")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length === 4 && !ZERO_SHA.test(parts[1]));

  if (base) {
    const mergeBase = git("merge-base", base, "HEAD");
    addWorkingTree(mergeBase);
    ranges.push(
      `${base} (merge base ${mergeBase.slice(0, 8)}) to the working tree and untracked files`,
    );
  } else if (pushes.length > 0) {
    if (!pushRemote) {
      return { files: undefined, ranges: ["pushed refs with no E2E_PUSH_REMOTE set"] };
    }
    for (const [, localSha, remoteRef, remoteSha] of pushes) {
      const isNew = ZERO_SHA.test(remoteSha);
      const base = pushDiffBase({
        localSha,
        remoteSha,
        remoteRef,
        remoteKnown: !isNew && tryGit("cat-file", "-e", `${remoteSha}^{commit}`) !== undefined,
        destinationMergeBase: isNew ? destinationMergeBase(pushRemote, localSha) : undefined,
      });
      if (base.full) return { files: undefined, ranges: [`${remoteRef}: ${base.full}`] };
      addDiff(base.from, localSha);
      ranges.push(
        `${base.from.slice(0, 8)}..${localSha.slice(0, 8)} (${isNew ? "new branch" : remoteRef})`,
      );
    }
  } else {
    const nearest = nearestMainBase("HEAD");
    if (!nearest) return { files: undefined, ranges: ["no main branch found"] };
    addWorkingTree(nearest.mergeBase);
    ranges.push(
      `${nearest.ref} (merge base ${nearest.mergeBase.slice(0, 8)}) to the working tree and untracked files`,
    );
  }
  return { files: [...files], ranges };
}

/** Every spec under e2e/, as Playwright discovers them: recursive, no snapshot folders. */
function listSpecs(dir = E2E_DIR) {
  const found = [];
  for (const entry of readdirSync(join(REPO_ROOT, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.endsWith("-snapshots")) continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...listSpecs(rel));
    else if (entry.name.endsWith(".spec.ts")) found.push(rel);
  }
  return found.sort();
}

function readRepoFile(file) {
  const full = join(REPO_ROOT, file);
  if (relative(REPO_ROOT, full).startsWith("..") || !existsSync(full)) return undefined;
  if (statSync(full).isDirectory()) return undefined;
  return readFileSync(full, "utf8");
}

function main() {
  const dashIndex = process.argv.indexOf("--", 2);
  const args = process.argv.slice(2, dashIndex < 0 ? undefined : dashIndex);
  const passThrough = dashIndex < 0 ? [] : process.argv.slice(dashIndex + 1);
  const listOnly = args.includes("--list");
  const baseIndex = args.indexOf("--base");
  const base = baseIndex >= 0 ? args[baseIndex + 1] : undefined;
  const specs = listSpecs();

  let plan;
  if (process.env.E2E_FULL === "1") {
    plan = { mode: "full", specs, reasons: ["E2E_FULL=1"] };
  } else {
    const { files, ranges } = changedFiles({
      base,
      pushRefs: process.env.E2E_PUSH_REFS,
      pushRemote: process.env.E2E_PUSH_REMOTE,
    });
    console.log(`e2e-affected: diffing ${ranges.join("; ")}`);
    plan = { mode: "full", specs, reasons: [`${ranges.join("; ")}, so running everything`] };
    if (files) {
      try {
        plan = selectSpecs(files, specs, readRepoFile);
      } catch (error) {
        plan.reasons = [`could not read ${error.message}, so running everything`];
      }
    }
  }

  for (const reason of plan.reasons) console.log(`  ${reason}`);
  if (plan.mode === "none") {
    console.log("e2e-affected: nothing to run");
    return 0;
  }
  console.log(
    plan.mode === "full"
      ? `e2e-affected: running the full suite (${specs.length} specs)`
      : `e2e-affected: running ${plan.specs.length} of ${specs.length} specs (E2E_FULL=1 runs them all)`,
  );
  if (listOnly) return 0;

  const playwright = [
    "scripts/hidden-desktop.mjs",
    "node",
    "node_modules/@playwright/test/cli.js",
    "test",
    "--config",
    "playwright.config.ts",
    ...(plan.mode === "full" ? [] : plan.specs),
    ...passThrough,
  ];
  const result = spawnSync(process.execPath, playwright, { cwd: REPO_ROOT, stdio: "inherit" });
  if (result.error) {
    console.error(`e2e-affected: could not start Playwright: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
