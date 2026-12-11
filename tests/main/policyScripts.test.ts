import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanGitEnv } from "./policyGitEnv";

const REPO_ROOT = path.resolve(__dirname, "../..");
const COMMIT_CHECK = path.join(REPO_ROOT, "scripts", "check-commit-msg.mjs");
const tempDirs: string[] = [];

type GitEnvBuilder = typeof cleanGitEnv;

function git(cwd: string, args: string[], buildEnv: GitEnvBuilder = cleanGitEnv): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: buildEnv() }).trim();
}

function initRepo(
  subject = "[test] - seed repository",
  source = "export const seed = 1;\n",
  buildEnv: GitEnvBuilder = cleanGitEnv,
) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-policy-"));
  tempDirs.push(cwd);
  git(cwd, ["init", "--initial-branch=main"], buildEnv);
  git(cwd, ["config", "user.name", "Policy Test"], buildEnv);
  git(cwd, ["config", "user.email", "policy@example.invalid"], buildEnv);
  fs.writeFileSync(path.join(cwd, "sample.ts"), source);
  git(cwd, ["add", "sample.ts"], buildEnv);
  git(cwd, ["commit", "--no-verify", "-m", subject], buildEnv);
  git(cwd, ["update-ref", "refs/remotes/origin/main", "HEAD"], buildEnv);
  return cwd;
}

function runCheck(script: string, args: string[], cwd: string, env = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...cleanGitEnv(), ...env },
  });
  if (result.error) throw result.error;
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function checkMessage(message: string) {
  const cwd = initRepo();
  const messagePath = path.join(cwd, "COMMIT_EDITMSG");
  fs.writeFileSync(messagePath, message);
  return runCheck(COMMIT_CHECK, [messagePath], cwd);
}

function stageSource(cwd: string, source: string): void {
  fs.writeFileSync(path.join(cwd, "sample.ts"), source);
  git(cwd, ["add", "sample.ts"]);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("commit subject policy", () => {
  it("accepts a documented tag and fully lowercase phrase", () => {
    expect(checkMessage("[fix] - itemdb: name and icon blueprints\n").status).toBe(0);
    expect(checkMessage("[ui] - remember last sub-tab\n").status).toBe(0);
    expect(checkMessage("[release] - publish build\n").status).toBe(0);
  });

  it("rejects undocumented tags", () => {
    const result = checkMessage("[bogus] - publish build\n");
    expect(result.status).toBe(1);
    expect(result.output).toContain("commit message rejected");
  });

  it("accepts proper nouns after a lowercase start", () => {
    expect(checkMessage("[docs] - note SteamOS support status\n").status).toBe(0);
  });

  it("rejects an uppercase first character", () => {
    const result = checkMessage("[fix] - Valid but uppercase start\n");
    expect(result.status).toBe(1);
    expect(result.output).toContain("lowercase phrase");
  });

  it("rejects commit bodies", () => {
    const result = checkMessage("[fix] - concise subject\n\nrestates the diff\n");
    expect(result.status).toBe(1);
    expect(result.output).toContain("no commit body");
  });
});

describe("CI range fallback", () => {
  it("checks a new branch against the default branch when before is zero", () => {
    const cwd = initRepo();
    git(cwd, ["checkout", "-b", "feature"]);
    stageSource(cwd, "export const feature = true;\n");
    git(cwd, ["commit", "--no-verify", "-m", "[fix] - Invalid uppercase start"]);

    const result = runCheck(COMMIT_CHECK, ["--ci"], cwd, {
      BASE_REF: "",
      BEFORE_SHA: "0000000000000000000000000000000000000000",
      DEFAULT_BRANCH: "main",
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Invalid uppercase start");
  });

  it("retains the normal push and pull-request ranges", () => {
    const cwd = initRepo();
    const before = git(cwd, ["rev-parse", "HEAD"]);
    git(cwd, ["checkout", "-b", "feature"]);
    stageSource(cwd, "export const feature = true;\n");
    git(cwd, ["commit", "--no-verify", "-m", "[fix] - Invalid uppercase start"]);

    const push = runCheck(COMMIT_CHECK, ["--ci"], cwd, {
      BASE_REF: "",
      BEFORE_SHA: before,
      DEFAULT_BRANCH: "main",
    });
    const pullRequest = runCheck(COMMIT_CHECK, ["--ci"], cwd, {
      BASE_REF: "main",
      BEFORE_SHA: "",
      DEFAULT_BRANCH: "main",
    });
    expect(push.status).toBe(1);
    expect(pullRequest.status).toBe(1);
  });

  it("checks HEAD when the default-branch range is empty", () => {
    const cwd = initRepo("[fix] - Invalid uppercase start");
    const env = {
      BASE_REF: "",
      BEFORE_SHA: "0000000000000000000000000000000000000000",
      DEFAULT_BRANCH: "main",
    };

    expect(runCheck(COMMIT_CHECK, ["--ci"], cwd, env).status).toBe(1);
  });
});

describe("git hook environment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("does not let inherited GIT_* variables reach the temp repository", async () => {
    const bystander = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-policy-bystander-"));
    tempDirs.push(bystander);
    git(bystander, ["init", "--initial-branch=main"]);
    const bystanderGitDir = path.join(bystander, ".git");
    const snapshot = () => ({
      config: fs.readFileSync(path.join(bystanderGitDir, "config"), "utf8"),
      refs: fs.existsSync(path.join(bystanderGitDir, "refs", "remotes")),
      head: fs.readFileSync(path.join(bystanderGitDir, "HEAD"), "utf8"),
    });
    const before = snapshot();

    // A real pre-push hook exports these before vitest starts, so they must exist before the
    // env builder module is evaluated. Re-import it fresh to reproduce that load order.
    vi.stubEnv("GIT_DIR", bystanderGitDir);
    vi.stubEnv("GIT_WORK_TREE", bystander);
    vi.stubEnv("GIT_INDEX_FILE", path.join(bystanderGitDir, "index"));
    vi.resetModules();
    const { cleanGitEnv: hookTimeEnv } = await import("./policyGitEnv");
    const cwd = initRepo("[test] - hook environment isolation", undefined, hookTimeEnv);

    expect(snapshot()).toEqual(before);
    expect(git(bystander, ["rev-list", "--all", "--count"])).toBe("0");
    expect(git(cwd, ["log", "-1", "--format=%s"])).toBe("[test] - hook environment isolation");
    expect(fs.existsSync(path.join(cwd, ".git"))).toBe(true);
  });
});
