const WFM_HOSTS = new Set(["warframe.market", "www.warframe.market"]);
const NON_LOCALIZED_PREFIXES = ["/static/", "/api/", "/v1/", "/v2/"];

/**
 * Localizes external warframe.market page URLs for the active UI locale:
 * Spanish ("es") uses `/es`; other locales use the unprefixed root site.
 */
export function localizeWfmExternalUrl(url: URL, locale: string): URL {
  if (url.protocol !== "https:" || !WFM_HOSTS.has(url.hostname.toLowerCase())) {
    return url;
  }
  const pathname = url.pathname;
  if (NON_LOCALIZED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return url;
  }

  const next = new URL(url.toString());
  const isEsPath = pathname === "/es" || pathname.startsWith("/es/");

  if (locale === "es") {
    if (!isEsPath) {
      next.pathname = pathname === "/" ? "/es/" : `/es${pathname}`;
    }
    return next;
  }

  if (isEsPath) {
    next.pathname = pathname === "/es" || pathname === "/es/" ? "/" : pathname.slice(3);
  }
  return next;
}
