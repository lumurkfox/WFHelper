<script lang="ts">
  import { send } from "../lib/ipc.js";
  import { tr } from "../lib/i18n.js";
  import ThemedButton from "./ThemedButton.svelte";

  /** warframe.market's own search for this weapon, opened in the browser. */
  let { marketUrl }: { marketUrl: string } = $props();
</script>

<!-- Muted like the surrounding empty states: WFM not answering is not an error. -->
<div class="flex flex-col items-center gap-1.5 py-4 text-center text-sm" data-wfm-unavailable>
  <div class="text-text-secondary">{$tr("rivens.wfmUnavailableTitle")}</div>
  <div class="text-xs text-text-muted">{$tr("rivens.wfmUnavailableHint")}</div>
  <ThemedButton size="compact" onClick={() => send("open-external", marketUrl)}
    >{$tr("common.openOnWarframeMarket")}</ThemedButton
  >
</div>
