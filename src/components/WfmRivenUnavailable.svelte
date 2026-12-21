<script lang="ts">
  import type { WfmRivenUnavailableReason } from "../../config/shared/wfmUnavailable.js";
  import { send } from "../lib/ipc.js";
  import { tr } from "../lib/i18n.js";
  import ThemedButton from "./ThemedButton.svelte";

  /** warframe.market's own search for this weapon, opened in the browser. */
  let {
    marketUrl,
    reason,
    httpStatus,
    retryAfterSec,
  }: {
    marketUrl: string;
    reason?: WfmRivenUnavailableReason | undefined;
    httpStatus?: number | undefined;
    retryAfterSec?: number | undefined;
  } = $props();

  const title = $derived.by(() => {
    switch (reason) {
      case "rate-limited":
        return retryAfterSec !== undefined
          ? $tr("rivens.wfmUnavailable.rateLimited", { seconds: retryAfterSec })
          : $tr("rivens.wfmUnavailable.rateLimitedNoWait");
      case "queue-full":
        return $tr("rivens.wfmUnavailable.queueFull");
      case "challenge":
        return $tr("rivens.wfmUnavailable.challenge");
      case "clearance-empty":
        return $tr("rivens.wfmUnavailable.clearanceEmpty");
      case "timeout":
        return $tr("rivens.wfmUnavailable.timeout");
      case "refused":
        return httpStatus !== undefined
          ? $tr("rivens.wfmUnavailable.refused", { status: httpStatus })
          : $tr("rivens.wfmUnavailable.refusedGeneric");
      case "server-error":
        return httpStatus !== undefined
          ? $tr("rivens.wfmUnavailable.serverError", { status: httpStatus })
          : $tr("rivens.wfmUnavailable.serverErrorGeneric");
      case "failed":
        return $tr("rivens.wfmUnavailable.failed");
      default:
        return $tr("rivens.wfmUnavailableTitle");
    }
  });

  const hint = $derived.by(() => {
    switch (reason) {
      case "rate-limited":
        return $tr("rivens.wfmUnavailable.rateLimitedHint");
      case "queue-full":
        return $tr("rivens.wfmUnavailable.queueFullHint");
      case "challenge":
        return $tr("rivens.wfmUnavailable.challengeHint");
      case "clearance-empty":
        return $tr("rivens.wfmUnavailable.clearanceEmptyHint");
      case "timeout":
        return $tr("rivens.wfmUnavailable.timeoutHint");
      case "refused":
        return $tr("rivens.wfmUnavailable.refusedHint");
      case "server-error":
        return $tr("rivens.wfmUnavailable.serverErrorHint");
      case "failed":
        return $tr("rivens.wfmUnavailable.failedHint");
      default:
        return $tr("rivens.wfmUnavailableHint");
    }
  });
</script>

<!-- Muted like the surrounding empty states: WFM not answering is not an error. -->
<div class="flex flex-col items-center gap-1.5 py-4 text-center text-sm" data-wfm-unavailable>
  <div class="text-text-secondary">{title}</div>
  <div class="text-xs text-text-muted">{hint}</div>
  <ThemedButton size="compact" onClick={() => send("open-external", marketUrl)}
    >{$tr("common.openOnWarframeMarket")}</ThemedButton
  >
</div>
