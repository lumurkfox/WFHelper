import { describe, expect, it } from "vitest";

import { WFM_RIVEN_UNAVAILABLE } from "../../../config/shared/wfmUnavailable";
import { alertErrorText } from "../../../src/lib/marketAlerts/errorText";
import { en } from "../../../src/i18n/en";

const translate = (key: keyof typeof en): string => en[key];

describe("alertErrorText", () => {
  it("shows the localized clearance-empty title and hint for the riven-unavailable code", () => {
    const text = alertErrorText(WFM_RIVEN_UNAVAILABLE, translate);

    expect(text).toBe(
      `${en["rivens.wfmUnavailable.clearanceEmpty"]} ${en["rivens.wfmUnavailable.clearanceEmptyHint"]}`,
    );
  });

  it("passes any other error through unchanged", () => {
    expect(alertErrorText("WFM request timeout", translate)).toBe("WFM request timeout");
  });
});
