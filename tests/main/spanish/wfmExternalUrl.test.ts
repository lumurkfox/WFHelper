import { describe, expect, it } from "vitest";

import { getOverlayLocale, setOverlayLocale } from "../../../ipc/overlayI18n";
import { localizeWfmExternalUrl } from "../../../services/spanish/wfmExternalUrl";

describe("localizeWfmExternalUrl", () => {
  it("adds /es prefix to warframe.market page URLs when locale is Spanish", () => {
    expect(localizeWfmExternalUrl(new URL("https://warframe.market"), "es").toString()).toBe(
      "https://warframe.market/es/",
    );
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/items/volt_prime_set"),
        "es",
      ).toString(),
    ).toBe("https://warframe.market/es/items/volt_prime_set");
    expect(
      localizeWfmExternalUrl(new URL("https://warframe.market/settings"), "es").toString(),
    ).toBe("https://warframe.market/es/settings");
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/auctions/search?type=riven&weapon_url_name=torid"),
        "es",
      ).toString(),
    ).toBe("https://warframe.market/es/auctions/search?type=riven&weapon_url_name=torid");
    expect(
      localizeWfmExternalUrl(
        new URL("https://www.warframe.market/auction/abc123"),
        "es",
      ).toString(),
    ).toBe("https://www.warframe.market/es/auction/abc123");
  });

  it("does not duplicate /es when the URL is already localized", () => {
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/es/items/volt_prime_set"),
        "es",
      ).toString(),
    ).toBe("https://warframe.market/es/items/volt_prime_set");
    expect(localizeWfmExternalUrl(new URL("https://warframe.market/es"), "es").toString()).toBe(
      "https://warframe.market/es",
    );
  });

  it("uses unprefixed warframe.market URLs when locale is English or another language", () => {
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/items/volt_prime_set"),
        "en",
      ).toString(),
    ).toBe("https://warframe.market/items/volt_prime_set");
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/es/items/volt_prime_set"),
        "en",
      ).toString(),
    ).toBe("https://warframe.market/items/volt_prime_set");
    expect(localizeWfmExternalUrl(new URL("https://warframe.market/es/"), "en").toString()).toBe(
      "https://warframe.market/",
    );
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/items/volt_prime_set"),
        "de",
      ).toString(),
    ).toBe("https://warframe.market/items/volt_prime_set");
  });

  it("leaves API, static assets, non-WFM hosts, and non-HTTPS URLs untouched", () => {
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/static/assets/icon.png"),
        "es",
      ).toString(),
    ).toBe("https://warframe.market/static/assets/icon.png");
    expect(
      localizeWfmExternalUrl(new URL("https://wiki.warframe.com/w/Volt"), "es").toString(),
    ).toBe("https://wiki.warframe.com/w/Volt");
    expect(
      localizeWfmExternalUrl(new URL("http://warframe.market/items/volt"), "es").toString(),
    ).toBe("http://warframe.market/items/volt");
  });

  it("reads the active overlay locale cleanly for external URLs", () => {
    setOverlayLocale("es");
    expect(getOverlayLocale()).toBe("es");
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/auction/xyz789"),
        getOverlayLocale(),
      ).toString(),
    ).toBe("https://warframe.market/es/auction/xyz789");

    setOverlayLocale("en");
    expect(getOverlayLocale()).toBe("en");
    expect(
      localizeWfmExternalUrl(
        new URL("https://warframe.market/auction/xyz789"),
        getOverlayLocale(),
      ).toString(),
    ).toBe("https://warframe.market/auction/xyz789");
  });
});
