import { describe, expect, it } from "vitest";

import {
  detectDefaultDateFormat,
  formatDate,
  formatDateTime,
  formatNamedDate,
  formatShortDate,
} from "../../../src/lib/dateFormat.js";

describe("detectDefaultDateFormat", () => {
  it("defaults to dmy outside a browser window", () => {
    expect(detectDefaultDateFormat()).toBe("dmy");
  });
});

describe("formatDate", () => {
  it("formats DD/MM/YYYY and MM/DD/YYYY in UTC and rejects invalid input", () => {
    const sample = Date.UTC(2026, 11, 20, 14, 5);
    expect(formatDate(sample, "dmy", true)).toBe("20/12/2026");
    expect(formatDate(sample, "mdy", true)).toBe("12/20/2026");
    expect(formatDate(Date.UTC(2026, 0, 5), "dmy", true)).toBe("05/01/2026");
    expect(formatDate(Date.UTC(2026, 0, 5), "mdy", true)).toBe("01/05/2026");
    expect(formatDate("not-a-date", "dmy")).toBe("");
  });
});

describe("formatShortDate", () => {
  it("formats DD/MM and MM/DD in UTC and rejects invalid input", () => {
    const sample = Date.UTC(2026, 7, 5);
    expect(formatShortDate(sample, "dmy", true)).toBe("05/08");
    expect(formatShortDate(sample, "mdy", true)).toBe("08/05");
    expect(formatShortDate(Number.NaN, "mdy", true)).toBe("");
  });
});

describe("formatDateTime", () => {
  it("formats date and clock time with optional 24h mode and custom separator", () => {
    const sample = new Date(2026, 11, 20, 9, 5, 3);
    expect(formatDateTime(sample, "dmy", "en", { clock24: true, separator: " " })).toBe(
      "20/12/2026 09:05",
    );
    expect(formatDateTime(sample, "mdy", "en", { clock24: true, separator: " " })).toBe(
      "12/20/2026 09:05",
    );
    expect(formatDateTime(sample, "dmy", "en", { clock24: true, seconds: true })).toBe(
      "20/12/2026, 09:05:03",
    );
    expect(formatDateTime("invalid", "dmy", "en")).toBe("");
  });
});

describe("formatNamedDate", () => {
  it("keeps day/month order for named months, years, weekdays, and times", () => {
    const sample = Date.UTC(2026, 11, 20, 14, 5);
    expect(formatNamedDate(sample, "dmy", "en", { utc: true })).toBe("20 Dec");
    expect(formatNamedDate(sample, "mdy", "en", { utc: true })).toBe("Dec 20");
    expect(formatNamedDate(sample, "dmy", "en", { year: true, utc: true })).toBe("20 Dec 2026");
    expect(formatNamedDate(sample, "mdy", "en", { year: true, utc: true })).toBe("Dec 20, 2026");
    expect(formatNamedDate(sample, "dmy", "en", { month: "long", utc: true })).toBe("20 December");
    expect(formatNamedDate(sample, "mdy", "en", { month: "long", utc: true })).toBe("December 20");
    expect(formatNamedDate(sample, "dmy", "en", { weekday: "short", utc: true })).toBe(
      "Sun, 20 Dec",
    );
    expect(formatNamedDate(sample, "mdy", "en", { weekday: "long", utc: true })).toBe(
      "Sunday, Dec 20",
    );
    const localSample = new Date(2026, 11, 20, 14, 5);
    expect(formatNamedDate(localSample, "dmy", "en", { time: true, clock24: true })).toBe(
      "20 Dec, 14:05",
    );
    expect(formatNamedDate(localSample, "mdy", "en", { time: true, clock24: true })).toBe(
      "Dec 20, 14:05",
    );
    expect(formatNamedDate("bad", "dmy", "en")).toBe("");
  });
});
