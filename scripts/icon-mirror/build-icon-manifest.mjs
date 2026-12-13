import crypto from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const repoRoot = path.resolve(__dirname, "..", "..");
const compiledRoot = path.join(repoRoot, ".electron-build");
const outputRoot = path.join(repoRoot, ".icon-mirror");
const publicRoot = path.join(outputRoot, "public");
const manifestPath = path.join(publicRoot, "manifest.json");
const indexPath = path.join(publicRoot, "index.html");
const sourceListPath = path.join(outputRoot, "source-urls.txt");
const headersPath = path.join(publicRoot, "_headers");

// The app rewrites icons to the mirror at runtime. Manifest generation needs
// the original upstream URLs so the hash paths match the downloaded files.
process.env.WFHELPER_ICON_MIRROR_DISABLED = "1";

function requireCompiled(relativePath) {
  const modulePath = path.join(compiledRoot, relativePath);
  if (!fs.existsSync(modulePath)) {
    throw new Error(
      `Missing compiled module ${modulePath}. Run this via "npm run icons:manifest" so build:main runs first.`,
    );
  }
  return require(modulePath);
}

function toExt(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const ext = path.extname(parsed.pathname).toLowerCase();
    return ext && ext.length <= 8 ? ext : ".png";
  } catch {
    return ".png";
  }
}

function toMirrorPath(rawUrl) {
  const hash = crypto.createHash("sha256").update(rawUrl).digest("hex").slice(0, 24);
  return `icons/${hash}${toExt(rawUrl)}`;
}

const exportImages = JSON.parse(
  fs.readFileSync(
    path.join(repoRoot, "node_modules", "warframe-public-export-plus", "ExportImages.json"),
    "utf-8",
  ),
);

// texture path -> contentHash; bundled package seed + DE live-manifest top-up (bundled lags patches)
const fallbackHashByPath = new Map(
  Object.entries(exportImages)
    .filter(([, value]) => value?.contentHash)
    .map(([texturePath, value]) => [texturePath, value.contentHash]),
);

// browse.wf lags DE's CDN on freshly added textures; give the downloader DE's copy to fall back to
function toFallbackUrl(sourceUrl) {
  const parsed = new URL(sourceUrl);
  if (parsed.hostname !== "browse.wf") return null;
  const contentHash = fallbackHashByPath.get(parsed.pathname);
  return contentHash
    ? `https://content.warframe.com/PublicExport${parsed.pathname}!${contentHash}`
    : null;
}

function addUrl(urls, value) {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  urls.add(trimmed);
}

// items newer than the bundled packages only have icons in DE's live overlay
async function loadOverlayFromDE() {
  const publicExport = requireCompiled("services/publicExportSource.js");
  await publicExport.refreshOverlayFromDE();
  const overlay = publicExport.getOverlay();
  if (!overlay) {
    console.warn("[icon-mirror] DE overlay unavailable - manifest limited to bundled packages");
    return;
  }
  for (const textureLocation of Object.values(overlay.images || {})) {
    const [texturePath, contentHash] = textureLocation.split("!");
    if (texturePath && contentHash) fallbackHashByPath.set(texturePath, contentHash);
  }
  const total = Object.values(overlay.exports).reduce(
    (count, items) => count + Object.keys(items || {}).length,
    0,
  );
  console.log(
    `[icon-mirror] DE overlay loaded (${total} items, ${Object.keys(overlay.images || {}).length} image mappings)`,
  );
}

function collectItemDatabaseUrls(urls) {
  const itemDb = requireCompiled("services/itemDatabase.js");
  itemDb.buildDatabase();
  const lookup = itemDb.getRendererLookup();
  for (const item of Object.values(lookup)) {
    addUrl(urls, item?.imageUrl);
  }
}

// WFM challenge-gates its thumbnails, so the Electron downloader mirrors them
// under stable /wfm/ keys.
async function collectWfmThumbEntries() {
  const { wfmThumbMirrorPath } = requireCompiled("config/shared/wfm.js");
  const response = await fetch("https://api.warframe.market/v2/items", {
    headers: {
      Platform: "pc",
      Language: "en",
      Crossplay: "true",
      Accept: "application/json",
      "user-agent": "WFHelper icon mirror builder",
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`WFM catalog HTTP ${response.status}`);
  const json = await response.json();
  const items = json?.data?.items || json?.data || [];
  if (!Array.isArray(items) || items.length === 0) throw new Error("WFM catalog empty");

  const byMirrorPath = new Map();
  for (const item of items) {
    const thumb = item?.i18n?.en?.thumb || item?.thumb;
    if (typeof thumb !== "string" || !thumb.trim()) continue;
    const sourceUrl = /^https?:\/\//i.test(thumb)
      ? thumb.trim()
      : `https://warframe.market/static/assets/${thumb.trim()}`;
    const mirrorPath = wfmThumbMirrorPath(sourceUrl);
    if (mirrorPath) byMirrorPath.set(mirrorPath, sourceUrl);
  }
  console.log(`[icon-mirror] WFM catalog: ${byMirrorPath.size} thumb entries`);
  return [...byMirrorPath.entries()].sort().map(([mirrorPath, sourceUrl]) => ({
    sourceUrl,
    sourceHost: "warframe.market",
    mirrorPath,
  }));
}

// Codex extras (conservation animals, objects, fragments) use DE textures the
// item database never touches; the codex data build writes their source URLs.
function collectCodexIconUrls(urls) {
  const listPath = path.join(__dirname, "codex-icon-urls.json");
  if (!fs.existsSync(listPath)) return;
  const sources = JSON.parse(fs.readFileSync(listPath, "utf-8"));
  if (Array.isArray(sources)) for (const source of sources) addUrl(urls, source);
}

// Calendar packs and 3-day boosters live in ExportBoosterPacks/ExportBundles
// rather than itemDatabase; mirror them so calendar chips load from assets.wfhelper.com.
function collectCalendarRewardUrls(urls) {
  const pepRoot = path.join(repoRoot, "node_modules", "warframe-public-export-plus");
  for (const file of ["ExportBoosterPacks.json", "ExportBundles.json"]) {
    const filePath = path.join(pepRoot, file);
    if (!fs.existsSync(filePath)) continue;
    const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    for (const [key, entry] of Object.entries(data)) {
      if (!/Calendar|Booster3Day|Resource(?:Amount|DropChance)3Day/.test(key)) continue;
      if (typeof entry?.icon === "string" && entry.icon.trim()) {
        const icon = entry.icon.trim();
        addUrl(urls, icon.startsWith("http") ? icon : `https://browse.wf${icon}`);
      }
    }
  }
}

// Syndicate sigils and vendor pack art need their own entries to load from the mirror.
function collectSyndicateSigilUrls(urls) {
  const pepRoot = path.join(repoRoot, "node_modules", "warframe-public-export-plus");
  const readExport = (file) => {
    const filePath = path.join(pepRoot, file);
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf-8")) : {};
  };
  const addIcon = (icon) => {
    if (typeof icon === "string" && icon) addUrl(urls, `https://browse.wf${icon}`);
  };
  const storeItems = new Set();
  for (const syndicate of Object.values(readExport("ExportSyndicates.json"))) {
    addIcon(syndicate.icon);
    for (const title of syndicate.titles ?? []) addIcon(title.icon);
    for (const favour of syndicate.favours ?? []) storeItems.add(favour.storeItem);
  }
  for (const vendor of Object.values(readExport("ExportVendors.json"))) {
    for (const offer of vendor.items ?? []) {
      storeItems.add(offer.storeItem);
      for (const price of offer.itemPrices ?? []) storeItems.add(price.ItemType);
    }
  }

  const packIcons = new Map();
  for (const file of ["ExportBundles.json", "ExportBoosterPacks.json"]) {
    for (const [uniqueName, entry] of Object.entries(readExport(file))) {
      if (typeof entry?.icon === "string" && entry.icon) packIcons.set(uniqueName, entry.icon);
    }
  }
  for (const storeItem of storeItems) {
    addIcon(packIcons.get(storeItem) ?? packIcons.get(storeItem.replace("/StoreItems/", "/")));
  }
}

function collectRelicDatabaseUrls(urls) {
  const relicService = requireCompiled("services/relicService.js");
  const relicDb = relicService.getRelicDatabase();
  for (const group of Object.values(relicDb.groups || {})) {
    addUrl(urls, group?.imageUrl);
    for (const quality of Object.values(group?.qualities || {})) {
      for (const reward of quality?.rewards || []) {
        addUrl(urls, reward?.imageUrl);
      }
    }
  }
}

function writeHeaders() {
  fs.writeFileSync(
    headersPath,
    [
      "/*",
      "  Access-Control-Allow-Origin: *",
      "  Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "  Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=()",
      "  Referrer-Policy: no-referrer",
      "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
      "  X-Content-Type-Options: nosniff",
      "  X-Frame-Options: DENY",
      "",
      "/icons/*",
      "  Cache-Control: public, max-age=31536000, immutable",
      "",
      "# hash-stripped keys: content updates in place, so no immutable here",
      "/wfm/*",
      "  Cache-Control: public, max-age=86400",
      "",
      "/manifest.json",
      "  Cache-Control: public, max-age=300",
      "",
    ].join("\n"),
  );
}

function writeIndex(manifest) {
  fs.writeFileSync(
    indexPath,
    [
      "<!doctype html>",
      '<html lang="en">',
      "<head>",
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1">',
      "  <title>WFHelper Icon Mirror</title>",
      "  <style>",
      "    body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, sans-serif; background: #101418; color: #e8eef5; }",
      "    main { width: min(560px, calc(100vw - 32px)); }",
      "    h1 { margin: 0 0 12px; font-size: 28px; font-weight: 650; }",
      "    p { margin: 0 0 16px; color: #aeb9c6; line-height: 1.5; }",
      "    a { color: #7cc7ff; }",
      "    code { color: #e8eef5; }",
      "  </style>",
      "</head>",
      "<body>",
      "  <main>",
      "    <h1>WFHelper Icon Mirror</h1>",
      `    <p>This static mirror currently serves ${manifest.count} generated icon files for the WFHelper desktop app.</p>`,
      '    <p><a href="/manifest.json">Open manifest.json</a></p>',
      "    <p>Icon files live under <code>/icons/&lt;hash&gt;.&lt;ext&gt;</code>.</p>",
      "  </main>",
      "</body>",
      "</html>",
      "",
    ].join("\n"),
  );
}

fs.mkdirSync(publicRoot, { recursive: true });

const urls = new Set();
await loadOverlayFromDE();
collectItemDatabaseUrls(urls);
collectRelicDatabaseUrls(urls);
collectCodexIconUrls(urls);
collectCalendarRewardUrls(urls);
collectSyndicateSigilUrls(urls);

const entries = [...urls].sort().map((sourceUrl) => {
  const parsed = new URL(sourceUrl);
  const fallbackUrl = toFallbackUrl(sourceUrl);
  return {
    sourceUrl,
    sourceHost: parsed.hostname,
    mirrorPath: toMirrorPath(sourceUrl),
    ...(fallbackUrl ? { fallbackUrl } : {}),
  };
});
entries.push(...(await collectWfmThumbEntries()));

const hostCounts = entries.reduce((counts, entry) => {
  counts[entry.sourceHost] = (counts[entry.sourceHost] || 0) + 1;
  return counts;
}, {});

const manifest = {
  generatedAt: new Date().toISOString(),
  count: entries.length,
  hostCounts,
  entries,
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
fs.writeFileSync(sourceListPath, `${entries.map((entry) => entry.sourceUrl).join("\n")}\n`);
writeIndex(manifest);
writeHeaders();

console.log(`[icon-mirror] wrote ${entries.length} icon entries to ${manifestPath}`);
console.log(`[icon-mirror] host counts: ${JSON.stringify(hostCounts)}`);
