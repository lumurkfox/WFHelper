<script lang="ts">
  import { overlaySettings, applyOverlaySettingsResponse } from "../../stores/overlaySettings.js";
  import { invoke } from "../../lib/ipc.js";
  import { tr } from "../../lib/i18n.js";
  import type { BountyAlert } from "../../types/ipc.js";
  import { worldLabel } from "../../lib/world/worldLabels.js";
  import { worldLabels } from "../../stores/world.js";
  import { titleCase } from "../../../config/shared/textNormalize.js";
  import {
    isPredictedBountyBoard,
    syndicateDisplayName,
  } from "../../../config/shared/bountyAlerts.js";
  import { bountyBoardName, isRetiredBountyWatch } from "../../lib/world/bountyAlerts.js";
  import type { SourceChannelToggles } from "../../../config/shared/notifications.js";

  /** How World state notifications are routed now; Settings owns the live copy. */
  export let worldRoute: SourceChannelToggles;
  /** Whether any webhook has a saved URL; a route with nowhere to go sends nothing. */
  export let webhookReady: boolean;

  let saving = false;
  let error = "";

  $: alerts = ($overlaySettings.bountyAlerts ?? []) as BountyAlert[];
  // Bounty alerts ride the World state route: desktop needs both the old World
  // switch and the route's desktop toggle, while a webhook only needs its own.
  $: desktopOff = $overlaySettings.worldNotificationsEnabled === false || !worldRoute.native;
  $: delivery = !desktopOff ? "desktop" : worldRoute.webhook && webhookReady ? "webhook" : "none";

  const chip =
    "inline-flex items-center rounded-full py-0.5 px-2 text-xs font-semibold border border-border bg-surface-hover text-text-secondary";

  async function removeAlert(alert: BountyAlert): Promise<void> {
    saving = true;
    error = "";
    try {
      const saved = await invoke("setOverlaySettings", {
        bountyAlertChange: {
          watch: false,
          syndicateKey: alert.syndicateKey,
          jobKey: alert.jobKey,
        },
      });
      if (saved) applyOverlaySettingsResponse(saved);
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : $tr("settings.fissureSaveFailed");
    } finally {
      saving = false;
    }
  }
</script>

<div class="mt-0 pt-0 border-t-0" data-bounty-alerts>
  <h4 class="m-0 mb-1 text-sm font-bold text-text-primary">{$tr("settings.bountyAlertsTitle")}</h4>
  <p class="text-xs text-text-secondary m-0 mb-2.5">{$tr("settings.bountyAlertsDesc")}</p>
  {#if delivery === "none"}
    <p class="text-xs text-warning m-0 mb-2" data-bounty-alerts-muted>
      {$tr("settings.bountyAlertsMuted")}
    </p>
  {:else if delivery === "webhook"}
    <p class="text-xs text-warning m-0 mb-2" data-bounty-alerts-muted>
      {$tr("settings.bountyAlertsWebhookOnly")}
    </p>
  {/if}

  {#if alerts.length === 0}
    <p class="text-xs text-text-secondary italic m-0 mb-2">{$tr("settings.bountyNoRules")}</p>
  {:else}
    <ul class="list-none m-0 mb-2 p-0 flex flex-col gap-1">
      {#each alerts as alert (alert.id)}
        <li class="flex items-start gap-1.5">
          <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span class={chip}
              >{bountyBoardName(
                alert.syndicateKey,
                syndicateDisplayName(alert.syndicateKey),
                $tr,
                $worldLabels,
              )}</span
            >
            {#if isPredictedBountyBoard(alert.syndicateKey)}
              <span
                class="inline-flex cursor-help items-center rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning"
                title={$tr("world.bountyPredictedTip")}
                data-bounty-predicted
                >{$tr("world.bountyPredicted")}<span class="sr-only"
                  >: {$tr("world.bountyPredictedTip")}</span
                ></span
              >
            {/if}
            {#if isRetiredBountyWatch(alert)}
              <span
                class="inline-flex cursor-help items-center rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-xs font-semibold text-danger"
                title={$tr("settings.bountyAlertRetiredTip")}
                data-bounty-retired
                >{$tr("settings.bountyAlertRetired")}<span class="sr-only"
                  >: {$tr("settings.bountyAlertRetiredTip")}</span
                ></span
              >
            {/if}
            <span class={chip}
              >{worldLabel(
                $worldLabels,
                alert.jobTitle ??
                  (isPredictedBountyBoard(alert.syndicateKey)
                    ? alert.missionType
                    : titleCase(alert.missionType)),
                alert.jobType ?? alert.missionType,
              )}</span
            >
            {#if alert.challengeName}
              <span class="min-w-0 text-xs font-medium text-text-primary" data-bounty-challenge-name
                >{alert.challengeName}</span
              >
            {/if}
            {#if alert.challengeDesc}
              <span class="min-w-0 text-xs text-text-secondary"
                >{worldLabel($worldLabels, alert.challengeDesc)}</span
              >
            {/if}
          </div>
          <button
            class="mt-0.5 shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-[var(--radius-md)] border border-border bg-transparent text-text-secondary cursor-pointer text-sm p-0 transition-[color,border-color,background] duration-150 hover:text-danger hover:border-danger/40 hover:bg-danger/10 disabled:opacity-40 disabled:cursor-not-allowed"
            title={$tr("settings.bountyRemoveAlert")}
            aria-label={$tr("settings.bountyRemoveAlert")}
            disabled={saving}
            on:click={() => removeAlert(alert)}>×</button
          >
        </li>
      {/each}
    </ul>
  {/if}

  {#if error}
    <p class="text-xs text-danger mt-1 mb-0">{error}</p>
  {/if}
</div>
