<script lang="ts">
  import type { SyndicateWikiData } from "../../../config/shared/syndicateWikiTypes.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { clockStore } from "../../lib/timers.js";
  import { formatTimeRemaining } from "../../lib/format.js";
  import {
    cadenceLabel,
    ownedCount,
    vendorCurrencies,
    vendorCycleCount,
    vendorGroupTiming,
    vendorRotates,
    vendorsFor,
  } from "../../lib/syndicates/detail.js";
  import {
    offeringKey,
    offeringMarketItems,
    offeringValues,
  } from "../../lib/syndicates/offeringValue.js";
  import { inventoryData, itemDb, wfmItems } from "../../stores/data.js";
  import { offeringPriceSource } from "../../stores/offeringPrices.js";
  import ItemImage from "../ItemImage.svelte";
  import ThemedPanel from "../ThemedPanel.svelte";
  import OfferingRow from "./OfferingRow.svelte";

  let { data, tag }: { data: SyndicateWikiData; tag: string } = $props();
  const vendors = $derived(vendorsFor(data, tag));
  const clock = clockStore(1000);
  const stock = $derived(
    vendors.flatMap((vendor) => vendor.groups.flatMap((group) => group.items)),
  );
  // Values come from the renderer's price cache only: nothing here asks the market.
  const marketRows = $derived(offeringMarketItems(stock, $itemDb, $wfmItems));
  const values = $derived(offeringValues(stock, marketRows, $offeringPriceSource));
</script>

<div class="grid gap-4">
  {#each vendors as vendor (vendor.id)}
    <article data-syndicate-vendor={vendor.id}>
      <ThemedPanel className="grid gap-4 p-4 text-sm text-text-secondary">
        <header class="flex flex-wrap items-center gap-x-5 gap-y-2">
          <h3 class="m-0 text-base font-semibold text-text-heading">{vendor.name}</h3>
          {#each vendorCurrencies(vendor) as price (price.itemType)}
            <span class="flex items-center gap-2">
              <ItemImage
                src={price.iconUrl}
                fallbackSrc={price.iconFallbackUrl}
                alt={price.name}
                cls="max-w-6 max-h-6"
              />
              {price.name}
              {#if $inventoryData}
                <strong class="text-text-primary tabular-nums"
                  >{ownedCount($inventoryData, price.itemType).toLocaleString($locale)}</strong
                >
              {/if}
            </span>
          {/each}
        </header>
        {#if vendorRotates(vendor)}
          <p data-vendor-full-list class="m-0 text-xs text-text-muted">
            {$tr("syndicates.vendorFullList", { vendor: vendor.name })}
          </p>
        {/if}
        {#each vendor.groups as group (group.key)}
          {@const label = cadenceLabel(group.cadence)}
          {@const timing = vendorGroupTiming(group.cadence, $clock)}
          {@const cycleCount = vendorCycleCount(group)}
          <section data-vendor-group={group.id} class="grid gap-2">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h4 data-vendor-cadence class="m-0 text-sm font-semibold text-text-primary">
                {#if label.kind === "static"}
                  {$tr("world.nightwaveAlways")}
                {:else if label.kind === "weekly"}
                  {$tr("syndicates.weekly")}
                {:else}
                  {$tr("syndicates.hours", {
                    hours: label.kind === "daily" ? 24 : label.periodHours,
                  })}
                {/if}
              </h4>
              {#if timing.kind === "rotating" && timing.nextAt !== null}
                {#key timing.cycle}
                  <span role="timer" data-vendor-countdown class="tabular-nums text-accent">
                    {$tr("syndicates.nextRotation", {
                      time: formatTimeRemaining(new Date(timing.nextAt), $clock),
                    })}
                  </span>
                {/key}
              {:else if timing.kind === "rotating"}
                <span data-vendor-untimed class="text-xs text-text-muted">
                  {$tr("syndicates.untimedCycle")}
                </span>
              {/if}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span
                data-vendor-possible
                class="rounded-full border border-border-subtle px-2 py-0.5 font-semibold text-text-primary"
                >{$tr("syndicates.possibleStock")}</span
              >
              {#if cycleCount !== null}
                {$tr(
                  timing.kind === "rotating" && timing.periodHours === 168
                    ? "syndicates.perWeek"
                    : "syndicates.perCycle",
                  { count: cycleCount },
                )}
              {/if}
            </div>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-2">
              {#each group.items as item}
                <OfferingRow {item} value={values.get(offeringKey(item))} />
              {/each}
            </div>
          </section>
        {/each}
      </ThemedPanel>
    </article>
  {/each}
</div>
