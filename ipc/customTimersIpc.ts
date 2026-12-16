import { assertMainRendererSender, handleAuthorized } from "./ipcSecurity";
import { broadcastToRenderers } from "./popoutIpc";
import * as customTimers from "../services/customTimers";
import { dispatch, dispatchReach } from "../services/notificationChannels";
import { canSendNotifications, sendDesktopNotificationRaw } from "./worldStateIpc";
import {
  CUSTOM_TIMERS_DELETE,
  CUSTOM_TIMERS_GET,
  CUSTOM_TIMERS_SAVE,
  CUSTOM_TIMERS_SET_ENABLED,
  CUSTOM_TIMERS_TEST,
  CUSTOM_TIMERS_UPDATED,
} from "../config/shared/ipcChannels";

export function register(): void {
  customTimers.initCustomTimers({
    // The player made the timer, so it has its own route and no World switch.
    // The text is theirs too, so the log line keeps it out.
    notify: (title, body) =>
      dispatch({ source: "customTimers", title, body }, () => {
        sendDesktopNotificationRaw(title, body, "world", { withholdText: true });
      }),
    reach: () => dispatchReach("customTimers", canSendNotifications()),
    broadcast: (timers) => broadcastToRenderers(CUSTOM_TIMERS_UPDATED, timers),
  });

  handleAuthorized(CUSTOM_TIMERS_GET, assertMainRendererSender, () =>
    customTimers.getCustomTimersSnapshot(),
  );
  handleAuthorized(
    CUSTOM_TIMERS_SAVE,
    assertMainRendererSender,
    (_event, draft: unknown, base?: unknown) => customTimers.saveCustomTimer(draft, base),
  );
  handleAuthorized(
    CUSTOM_TIMERS_SET_ENABLED,
    assertMainRendererSender,
    (_event, id: unknown, enabled: unknown) => customTimers.setCustomTimerEnabled(id, enabled),
  );
  handleAuthorized(CUSTOM_TIMERS_DELETE, assertMainRendererSender, (_event, id: unknown) =>
    customTimers.deleteCustomTimer(id),
  );
  handleAuthorized(CUSTOM_TIMERS_TEST, assertMainRendererSender, (_event, id: unknown) =>
    customTimers.testCustomTimer(id),
  );
}

export function shutdown(): void {
  customTimers.shutdownCustomTimers();
}
