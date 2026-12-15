<script lang="ts">
  import type {
    SyndicateOffering,
    SyndicateVendorItem,
  } from "../../../config/shared/syndicateWikiTypes.js";
  import { storeItemPath } from "../../../config/shared/itemPath.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { send } from "../../lib/ipc.js";
  import { buildWikiUrl } from "../../lib/wikiUrl.js";
  import { buildParsedItemFromDb } from "../../lib/parsedItemFromDb.js";
  import { isOwned, OFFERING_CATEGORY_LABELS } from "../../lib/syndicates/detail.js";
  import { formatPerThousand, type OfferingValue } from "../../lib/syndicates/offeringValue.js";
  import { componentOwnership, itemDb, usableInventory } from "../../stores/data.js";
  import { activeItem } from "../../stores/modals.js";
  import ItemImage from "../ItemImage.svelte";
  import MarketMetricStrip from "../MarketMetricStrip.svelte";

  let {
    item,
    value,
    showRank = false,
    locked = false,
  }: {
    item: SyndicateOffering | SyndicateVendorItem;
    /** Market value of what the row sells; absent for items nobody trades. */
    value?: OfferingValue | undefined;
    /** Name the required rank on the row, for lists that are not grouped by rank. */
    showRank?: boolean;
    /** The player has not reached the required rank. */
    locked?: boolean;
  } = $props();
  const path = $derived(storeItemPath(item.itemType || item.storeItem));
  const entry = $derived($itemDb[path]);
  const owned = $derived(isOwned($usableInventory, item));
  const standing = $derived(item.standingCost ?? 0);
  const credits = $derived("creditsCost" in item ? item.creditsCost : 0);
  const glyphs = {
    mods: "M5 3h14v18H5z M8 7h8M8 11h8M8 15h4",
    arcanes: "M12 2l9 5v10l-9 5-9-5V7z M12 6l5 6-5 6-5-6z",
    weapons: "M3 21l5-5m-3-3 6 6m-4-4L17 4l4-1-1 4-11 10",
    blueprints: "M5 3h10l4 4v14H5z M9 17v-6h6v6z",
    cosmetics: "M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z",
    gear: "M3 7h18v13H3z M8 7V4h8v3 M3 12h18 M10 12v3h4v-3",
    resources: "M3 8l5-5h8l5 5-9 13z M3 8h18M8 8l4 13 4-13",
    other: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10",
  };

  function open() {
    if (entry) activeItem.set(buildParsedItemFromDb(path, entry, $componentOwnership));
    else send("open-external", buildWikiUrl(item.name));
  }
</script>

<button
  type="button"
  data-offering={item.itemType}
  data-locked={locked || undefined}
  onclick={open}
  title={entry ? undefined : $tr("wiki.openOnWikiTitle")}
  class="grid w-full cursor-pointer grid-cols-[40px_minmax(0,1fr)_11rem] items-center gap-3 rounded-[var(--radius-md)] border border-border-subtle bg-bg-surface p-2 text-left text-sm text-text-primary hover:border-accent"
  class:opacity-70={locked}
>
  <span class="flex size-10 items-center justify-center" aria-hidden="true">
    {#if item.iconUrl}
      <ItemImage
        src={item.iconUrl}
        fallbackSrc={item.iconFallbackUrl}
        alt={item.name}
        cls="max-h-10 max-w-10"
      />
    {:else}
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        stroke="currentColor"
        fill="none"
        class="text-text-secondary"
        stroke-width="1.5"
        stroke-linejoin="round"
      >
        <path d={glyphs["category" in item ? item.category : "other"]} />
      </svg>
    {/if}
  </span>
  <span class="flex min-w-0 flex-col gap-1">
    <span class="font-medium [overflow-wrap:anywhere]">
      {item.name}
      {#if "quantity" in item && item.quantity > 1}
        × {item.quantity.toLocaleString($locale)}{/if}
      {#if !entry}<span class="text-accent" aria-hidden="true">↗</span><span class="sr-only"
          >{$tr("wiki.openOnWikiTitle")}</span
        >{/if}
    </span>
    <span class="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
      {#if "category" in item}
        {$tr(OFFERING_CATEGORY_LABELS[item.category])}
      {:else}
        {#if item.requiredRank !== null}<span
            >{$tr("browse.rankValue", { value: item.requiredRank })}</span
          >{/if}
        {#if item.purchaseLimit !== null}<span
            >{$tr("syndicates.purchaseLimit", { count: item.purchaseLimit })}</span
          >{/if}
      {/if}
      {#if showRank && "category" in item && item.requiredRank !== null}<span
          data-offering-rank-required
          class={locked ? "text-warning" : undefined}
          >{locked
            ? $tr("syndicates.reachRank", { level: item.requiredRank })
            : $tr("browse.rankValue", { value: item.requiredRank })}</span
        >{/if}
      {#if owned}<span data-owned class="rounded-full border border-success px-2 text-success"
          >{$tr("common.owned")}</span
        >{/if}
    </span>
  </span>
  <span class="flex flex-col items-end gap-1 text-right tabular-nums">
    {#if "prices" in item}
      {#each item.prices as price}
        <span class="flex items-center gap-1 text-xs">
          <ItemImage
            src={price.iconUrl}
            fallbackSrc={price.iconFallbackUrl}
            alt={price.name}
            cls="max-h-5 max-w-5 shrink-0"
          />
          <span>{price.count.toLocaleString($locale)} {price.name}</span>
        </span>
      {/each}
    {/if}
    {#if standing > 0}
      <span>{$tr("dailies.standing", { amount: standing.toLocaleString($locale) })}</span>
    {/if}
    {#if credits > 0}
      <span class={standing > 0 ? "text-xs text-text-secondary" : undefined}>
        {standing > 0 ? "+ " : ""}{$tr("syndicates.creditPrice", {
          amount: credits.toLocaleString($locale),
        })}
      </span>
    {:else if "creditsCost" in item && standing <= 0}
      <span>{$tr("syndicates.freeOffering")}</span>
    {/if}
    {#if value}
      <span data-offering-value class="flex flex-col items-end">
        <MarketMetricStrip
          platinum={value.plat === null ? null : value.plat.toLocaleString($locale)}
          state={value.loading ? "loading" : "no-data"}
          showDucats={false}
          size="compact"
          justify="end"
          wrap={false}
        />
        {#if value.perThousand !== null}
          <span data-offering-per-standing class="text-xs text-text-secondary"
            >{$tr("syndicates.platPerStanding", {
              value: formatPerThousand(value.perThousand, $locale),
            })}</span
          >
        {/if}
      </span>
    {/if}
  </span>
</button>
