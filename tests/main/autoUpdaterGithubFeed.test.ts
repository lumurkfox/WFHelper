import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

import { NsisUpdater } from "electron-updater";
import { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs electron-updater's own NsisUpdater and GitHubProvider (no mocks) against a
// local server that plays the GitHub host. Only two seams are replaced: the app
// adapter (no Electron app) and the HTTP transport (node http instead of
// Electron's net module). Release selection and the "is it newer" decision are
// the library's.

interface Release {
  tag: string;
  prerelease: boolean;
}

const OWNER = "owner";
const REPO = "repo";
const SHA512 = Buffer.alloc(64, 7).toString("base64");

function latestYml(version: string): string {
  const file = `WFHelper-${version}-Setup.exe`;
  return [
    `version: ${version}`,
    "files:",
    `  - url: ${file}`,
    `    sha512: ${SHA512}`,
    "    size: 1048576",
    `path: ${file}`,
    `sha512: ${SHA512}`,
    "releaseDate: '2026-12-01T00:00:00.000Z'",
    "",
  ].join("\n");
}

function startGithubHost(releases: Release[]) {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push(url.pathname);
    const base = `http://${req.headers.host}`;
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { "Content-Type": type });
      res.end(body);
    };

    if (url.pathname === `/${OWNER}/${REPO}/releases.atom`) {
      // GitHub lists releases newest first; callers pass them in that order.
      const entries = releases
        .map(
          (release) =>
            `<entry><id>tag:${release.tag}</id>` +
            `<link rel="alternate" type="text/html" href="${base}/${OWNER}/${REPO}/releases/tag/${release.tag}"/>` +
            `<title>${release.tag}</title><content type="html">notes ${release.tag}</content></entry>`,
        )
        .join("");
      send(
        200,
        "application/atom+xml",
        `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`,
      );
      return;
    }

    // A custom host uses the GitHub Enterprise style API path.
    if (url.pathname === `/api/v3/repos/${OWNER}/${REPO}/releases/latest`) {
      const latest = releases.find((release) => !release.prerelease);
      if (!latest) return send(404, "application/json", "{}");
      send(200, "application/json", JSON.stringify({ tag_name: latest.tag }));
      return;
    }

    // Per-platform names (latest.yml, latest-linux.yml, ...) all resolve here.
    const channelFile = new RegExp(
      `^/${OWNER}/${REPO}/releases/download/(v[^/]+)/latest(-[a-z0-9]+)?\\.yml$`,
    ).exec(url.pathname);
    if (channelFile) {
      // Releases ship latest.yml only, so beta.yml is a 404 (the real fallback).
      send(200, "text/yaml", latestYml(channelFile[1].slice(1)));
      return;
    }
    send(404, "text/plain", "not found");
  });

  return new Promise<{ port: number; requests: string[]; close: () => Promise<void> }>(
    (resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve({
          port: (server.address() as AddressInfo).port,
          requests,
          close: () => new Promise((done) => server.close(() => done())),
        });
      });
    },
  );
}

// The library's executor with Electron's net module swapped for node http.
class NodeHttpExecutor extends ElectronHttpExecutor {
  createRequest(options: http.RequestOptions, callback: (response: http.IncomingMessage) => void) {
    return http.request(options, callback) as never;
  }
  addRedirectHandlers() {
    // Node's http does not emit Electron's "redirect" event.
  }
}

describe("electron-updater GitHub feed selection (real provider)", () => {
  let userData: string;

  beforeAll(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-updater-"));
  });

  afterAll(() => {
    fs.rmSync(userData, { recursive: true, force: true });
  });

  async function check(options: {
    currentVersion: string;
    allowPrerelease: boolean;
    releases: Release[];
    platform?: typeof process.platform;
  }) {
    const host = await startGithubHost(options.releases);
    try {
      const updater = new NsisUpdater(undefined, {
        version: options.currentVersion,
        name: "WFHelper",
        isPackaged: true,
        appUpdateConfigPath: path.join(userData, "app-update.yml"),
        userDataPath: userData,
        baseCachePath: userData,
        whenReady: async () => undefined,
        relaunch: () => undefined,
        quit: () => undefined,
        onQuit: () => undefined,
      });
      updater.logger = null;
      // The metadata file name depends on the platform (latest.yml on Windows,
      // latest-linux.yml on Linux); pin it so the run is the same on every OS.
      (updater as unknown as { _testOnlyOptions: unknown })._testOnlyOptions = {
        platform: options.platform ?? "win32",
        isUseDifferentialDownload: false,
      };
      // Set before setFeedURL so the provider is built with this executor.
      (updater as unknown as { httpExecutor: unknown }).httpExecutor = new NodeHttpExecutor();
      updater.setFeedURL({
        provider: "github",
        owner: OWNER,
        repo: REPO,
        host: `127.0.0.1:${host.port}`,
        protocol: "http",
      });
      // The constructor turns this on for a beta build; the app's setting decides.
      updater.allowPrerelease = options.allowPrerelease;
      updater.autoDownload = false;

      const result = await updater.checkForUpdates();
      return { result, requests: host.requests };
    } finally {
      await host.close();
    }
  }

  const feed: Release[] = [
    { tag: "v2.2.2-beta.1", prerelease: true },
    { tag: "v2.2.1", prerelease: false },
    { tag: "v2.2.0", prerelease: false },
  ];

  it("offers the newer beta when betas are on", async () => {
    const { result, requests } = await check({
      currentVersion: "2.2.1",
      allowPrerelease: true,
      releases: feed,
    });

    expect(result?.updateInfo.version).toBe("2.2.2-beta.1");
    expect(result?.isUpdateAvailable).toBe(true);
    expect(requests).toContain(`/${OWNER}/${REPO}/releases/download/v2.2.2-beta.1/latest.yml`);
  });

  it.each([
    ["win32", "latest.yml"],
    ["linux", "latest-linux.yml"],
    ["darwin", "latest-mac.yml"],
  ] as const)("requests the %s metadata file name (%s)", async (platform, fileName) => {
    const { result, requests } = await check({
      currentVersion: "2.2.1",
      allowPrerelease: true,
      releases: feed,
      platform,
    });

    expect(result?.updateInfo.version).toBe("2.2.2-beta.1");
    expect(requests).toContain(`/${OWNER}/${REPO}/releases/download/v2.2.2-beta.1/${fileName}`);
  });

  it("stays on the stable release when betas are off", async () => {
    const { result, requests } = await check({
      currentVersion: "2.2.1",
      allowPrerelease: false,
      releases: feed,
    });

    expect(result?.updateInfo.version).toBe("2.2.1");
    expect(result?.isUpdateAvailable).toBe(false);
    expect(requests).toContain(`/api/v3/repos/${OWNER}/${REPO}/releases/latest`);
    expect(requests.some((entry) => entry.includes("2.2.2-beta.1"))).toBe(false);
  });

  it("moves from a beta to the stable release of the same version", async () => {
    const { result } = await check({
      currentVersion: "2.2.2-beta.1",
      allowPrerelease: true,
      releases: [
        { tag: "v2.2.2", prerelease: false },
        { tag: "v2.2.2-beta.1", prerelease: true },
        { tag: "v2.2.1", prerelease: false },
      ],
    });

    expect(result?.updateInfo.version).toBe("2.2.2");
    expect(result?.isUpdateAvailable).toBe(true);
  });
});
