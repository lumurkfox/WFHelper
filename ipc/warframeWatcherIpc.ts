import { assertMainRendererSender, handleAuthorized } from "./ipcSecurity";
import { WARFRAME_WATCHER_RESTART, WARFRAME_WATCHER_STATUS } from "../config/shared/ipcChannels";
import { getWarframeWatcherStatus, restartWarframeWatcher } from "../services/warframeLifecycle";

/** Settings-only: both channels take no arguments, so a renderer cannot pick what runs. */
export function register(): void {
  handleAuthorized(WARFRAME_WATCHER_STATUS, assertMainRendererSender, () =>
    getWarframeWatcherStatus(),
  );
  handleAuthorized(WARFRAME_WATCHER_RESTART, assertMainRendererSender, () =>
    restartWarframeWatcher(),
  );
}
