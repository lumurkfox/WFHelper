import { WFM_RIVEN_UNAVAILABLE } from "../../../config/shared/wfmUnavailable.js";
import type { MessageKey } from "../i18n.js";

/** Player-facing text for an alert engine error: the riven-unavailable code
 *  becomes localized copy; any other error is shown as the engine wrote it. */
export function alertErrorText(error: string, translate: (key: MessageKey) => string): string {
  if (error !== WFM_RIVEN_UNAVAILABLE) return error;
  return `${translate("rivens.wfmUnavailable.clearanceEmpty")} ${translate("rivens.wfmUnavailable.clearanceEmptyHint")}`;
}
