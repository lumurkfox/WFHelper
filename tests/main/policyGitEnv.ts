import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EMPTY_GIT_CONFIG = path.join(os.tmpdir(), "wfh-policy-empty.gitconfig");
const EMPTY_XDG_CONFIG = path.join(os.tmpdir(), "wfh-policy-xdg");
fs.writeFileSync(EMPTY_GIT_CONFIG, "");
fs.mkdirSync(EMPTY_XDG_CONFIG, { recursive: true });

// Git hooks export GIT_DIR, GIT_INDEX_FILE and friends. Inherited, they would aim the temp-repo
// commands at the repository running the suite, so every GIT_* variable is dropped. process.env is
// read on every call, not snapshotted at module load, so a hook variable present when the module
// is evaluated or set later still never reaches the child.
export function cleanGitEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^GIT_/i.test(key)) env[key] = value;
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG,
    GIT_CONFIG_NOSYSTEM: "1",
    XDG_CONFIG_HOME: EMPTY_XDG_CONFIG,
  };
}
