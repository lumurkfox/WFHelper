/* global __dirname, process, URL, Response */
const path = require("node:path");
const { app } = require("electron");

const root = path.resolve(__dirname, "../..");
app.getAppPath = () => root;
process.env.VITE_WFM_BACKEND_URL = "https://bulk-sell.invalid";
const { WFM_PRICE_BASIS } = require("../../.electron-build/config/shared/wfmStats.js");
const slug = "bronco_prime_receiver";

globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://bulk-sell.invalid/v1/wfm-items") {
    return Response.json({
      ok: true,
      items: [
        {
          id: "111111111111111111111111",
          slug,
          gameRef: "/Lotus/Types/Recipes/Weapons/WeaponParts/BroncoPrimeReceiver",
          i18n: { en: { name: "Bronco Prime Receiver" } },
        },
      ],
    });
  }
  if (url === `https://api.warframe.market/v2/orders/item/${slug}`) {
    return Response.json({
      data: [1, 60, 62, 65, 70].map((platinum) => ({
        type: "sell",
        platinum,
        quantity: 1,
        visible: true,
        user: { ingameName: `Seller${platinum}`, status: "ingame" },
      })),
    });
  }
  if (url === `https://bulk-sell.invalid/v1/prices/${slug}`) {
    return Response.json({ ok: true, data: { slug, median: 150, priceBasis: WFM_PRICE_BASIS } });
  }
  return Response.json({ error: "Bulk sell fixture has no network data" }, { status: 503 });
};

require(path.join(root, ".electron-build/main.js"));

// The public client normally sends requests through Chromium or Node HTTPS.
const client = require("../../.electron-build/services/wfmClient.js");
client.requestPublicGet = async (api, endpoint) => {
  const response = await globalThis.fetch(`https://api.warframe.market/${api}${endpoint}`);
  return { status: response.status, body: await response.json() };
};
