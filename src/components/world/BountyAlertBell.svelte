<script lang="ts">
  import { overlaySettings, applyOverlaySettingsResponse } from "../../stores/overlaySettings.js";
  import { invoke } from "../../lib/ipc.js";
  import { tr } from "../../lib/i18n.js";
  import { log } from "../../lib/log.js";
  import { addToast } from "../../stores/toasts.js";
  import { bountyAlertChangeFor, findBountyAlert } from "../../lib/world/bountyAlerts.js";
  import { bountyJobKey, type BountyJobLike } from "../../../config/shared/bountyAlerts.js";

  export let group: { syndicate: string; syndicateKey: string };
  export let job: BountyJobLike;
  /** Shown in the button's name so a screen reader says which bounty it watches. */
  export let label: string;

  let saving = false;

  $: alerts = $overlaySettings.bountyAlerts ?? [];
  $: watched = !!findBountyAlert(alerts, group, job);
  $: watchable = bountyJobKey(job) !== null;
  $: title = watched ? $tr("world.bountyAlertOff") : $tr("world.bountyAlertOn");

  async function toggle(): Promise<void> {
    const change = bountyAlertChangeFor(alerts, group, job);
    if (saving || !change) return;
    saving = true;
    try {
      const saved = await invoke("setOverlaySettings", { bountyAlertChange: change });
      if (saved) applyOverlaySettingsResponse(saved);
    } catch (err) {
      log.warn("[BountyAlerts] could not save the bounty watch:", err);
      addToast({ level: "error", message: $tr("world.bountyAlertSaveFailed") });
    } finally {
      saving = false;
    }
  }
</script>

{#if watchable}
  <button
    type="button"
    class="bounty-bell inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-transparent bg-transparent p-0 cursor-pointer transition-colors duration-100 hover:border-border focus-visible:border-accent disabled:cursor-wait {watched
      ? 'text-accent'
      : 'text-text-muted hover:text-text-secondary'}"
    class:bounty-bell-idle={!watched}
    aria-pressed={watched}
    aria-label={`${title}: ${label}`}
    {title}
    disabled={saving}
    data-bounty-bell
    on:click|stopPropagation={toggle}
  >
    <svg
      class="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill={watched ? "currentColor" : "none"}
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      ><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path
        d="M10.3 21a1.94 1.94 0 0 0 3.4 0"
      /></svg
    >
  </button>
{/if}

<style>
  /* Unwatched bells stay faint until their row is pointed at or focused, so a
     board of seven rows does not read as seven alarms. */
  .bounty-bell-idle {
    opacity: 0.45;
  }
  :global(.bounty-row:hover) .bounty-bell-idle,
  .bounty-bell-idle:focus-visible {
    opacity: 1;
  }
</style>
