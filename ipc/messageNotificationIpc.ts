import ctx from "./context";
import { sendDesktopNotificationRaw } from "./worldStateIpc";
import { normalizeErrorMessage } from "../config/shared/errors";
import * as warframeStatus from "../services/warframeStatus";
import { withScope } from "../services/logger";
import { dispatch } from "../services/notificationChannels";
import { whisperNotificationText } from "../services/korean/koNotifications";

const log = withScope("messageNotification");

/** True once a notification was dispatched; false when skipped (focused) or failed. */
export async function notifyInGameMessage(playerName: string): Promise<boolean> {
  try {
    // EE.log cannot distinguish sent and received whisper tabs. Treat tabs opened
    // while the game is focused as outgoing unless the user opted in.
    if (!ctx.overlaySettings.messageNotificationsWhileFocused) {
      const status = await warframeStatus.getStatus({ force: true });
      if (status.isFocused) {
        log.info("[Message] Warframe focused - skipping (self-sent or already visible)");
        return false;
      }
    }

    const { title, body } = whisperNotificationText(playerName);
    dispatch({ source: "whisper", title, body }, () => {
      if (ctx.overlaySettings.messageNotificationsEnabled === false) return;
      sendDesktopNotificationRaw(title, body, "message");
    });
    return true;
  } catch (err) {
    log.warn("[Message] notify failed:", normalizeErrorMessage(err));
    return false;
  }
}
