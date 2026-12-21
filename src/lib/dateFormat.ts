export const DATE_FORMATS = ["dmy", "mdy"] as const;
export type DateFormatOrder = (typeof DATE_FORMATS)[number];

export const DATE_FORMAT_OPTIONS: ReadonlyArray<{ value: DateFormatOrder; label: string }> = [
  { value: "dmy", label: "DD/MM/YYYY" },
  { value: "mdy", label: "MM/DD/YYYY" },
];

/** Picks DD/MM or MM/DD from the browser locale, defaulting to DD/MM outside a browser. */
export function detectDefaultDateFormat(): DateFormatOrder {
  if (typeof window === "undefined") return "dmy";
  try {
    const parts = new Intl.DateTimeFormat().formatToParts(new Date(2026, 11, 20));
    const monthIndex = parts.findIndex((p) => p.type === "month");
    const dayIndex = parts.findIndex((p) => p.type === "day");
    const yearIndex = parts.findIndex((p) => p.type === "year");
    if (monthIndex >= 0 && dayIndex >= 0 && yearIndex >= 0) {
      if (monthIndex < dayIndex && dayIndex < yearIndex) return "mdy";
    }
  } catch {
    // Fall back to DMY when Intl cannot inspect host locale parts.
  }
  return "dmy";
}

function toDate(value: Date | number | string): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function clockTime(d: Date, locale: string, clock24?: boolean, seconds?: boolean): string {
  if (clock24) {
    return seconds
      ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
      : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
  }).format(d);
}

/** Formats a numeric date as DD/MM/YYYY or MM/DD/YYYY. */
export function formatDate(
  value: Date | number | string,
  order: DateFormatOrder,
  utc = false,
): string {
  const d = toDate(value);
  if (!d) return "";
  const day = pad2(utc ? d.getUTCDate() : d.getDate());
  const month = pad2((utc ? d.getUTCMonth() : d.getMonth()) + 1);
  const year = utc ? d.getUTCFullYear() : d.getFullYear();
  return order === "mdy" ? `${month}/${day}/${year}` : `${day}/${month}/${year}`;
}

/** Formats a short numeric date as DD/MM or MM/DD. */
export function formatShortDate(
  value: Date | number | string,
  order: DateFormatOrder,
  utc = false,
): string {
  const d = toDate(value);
  if (!d) return "";
  const day = pad2(utc ? d.getUTCDate() : d.getDate());
  const month = pad2((utc ? d.getUTCMonth() : d.getMonth()) + 1);
  return order === "mdy" ? `${month}/${day}` : `${day}/${month}`;
}

/** Formats a numeric date and localized (or 24h) clock time. */
export function formatDateTime(
  value: Date | number | string,
  order: DateFormatOrder,
  locale: string,
  options?: { clock24?: boolean; seconds?: boolean; separator?: string },
): string {
  const d = toDate(value);
  if (!d) return "";
  const datePart = formatDate(d, order);
  const timePart = clockTime(d, locale, options?.clock24, options?.seconds);
  return `${datePart}${options?.separator ?? ", "}${timePart}`;
}

/** Formats a date with a localized month name, preserving day/month order. */
export function formatNamedDate(
  value: Date | number | string,
  order: DateFormatOrder,
  locale: string,
  options?: {
    year?: boolean;
    month?: "short" | "long";
    weekday?: "short" | "long";
    time?: boolean;
    clock24?: boolean;
    utc?: boolean;
  },
): string {
  const d = toDate(value);
  if (!d) return "";
  const day = options?.utc ? d.getUTCDate() : d.getDate();
  const year = options?.utc ? d.getUTCFullYear() : d.getFullYear();
  const tz = options?.utc ? { timeZone: "UTC" as const } : {};
  const month = new Intl.DateTimeFormat(locale, {
    month: options?.month ?? "short",
    ...tz,
  }).format(d);
  let out =
    order === "mdy"
      ? options?.year
        ? `${month} ${day}, ${year}`
        : `${month} ${day}`
      : options?.year
        ? `${day} ${month} ${year}`
        : `${day} ${month}`;
  if (options?.weekday) {
    const weekday = new Intl.DateTimeFormat(locale, {
      weekday: options.weekday,
      ...tz,
    }).format(d);
    out = `${weekday}, ${out}`;
  }
  if (options?.time) {
    out = `${out}, ${clockTime(d, locale, options?.clock24)}`;
  }
  return out;
}
