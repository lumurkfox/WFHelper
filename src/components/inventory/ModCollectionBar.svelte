<script lang="ts">
  import { tr } from "../../lib/i18n.js";
  import SegmentedControl from "../SegmentedControl.svelte";
  import {
    MOD_RARITIES,
    MOD_RARITY_LABEL_KEYS,
    MOD_SLOTS,
    MOD_SLOT_LABEL_KEYS,
    MOD_SOURCE_KINDS,
    MOD_SOURCE_LABEL_KEYS,
    countActiveModFilters,
    modCollectionNeedsInventory,
    modSetLabel,
    type ModCollectionFilters,
    type ModFilterOptions,
    type ModOwnership,
    type ModSetProgress,
  } from "../../lib/inventory/modCollection.js";

  export let filters: ModCollectionFilters;
  export let options: ModFilterOptions;
  export let setProgress: ModSetProgress | null = null;
  export let inventoryLoaded = true;
  export let onChange: (patch: Partial<ModCollectionFilters>) => void;

  $: ownershipOptions = [
    { value: "owned" as ModOwnership, label: $tr("mods.ownership.owned") },
    { value: "all" as ModOwnership, label: $tr("mods.ownership.all") },
    { value: "missing" as ModOwnership, label: $tr("mods.ownership.missing") },
  ];
  $: activeCount = countActiveModFilters(filters);
  $: needsInventory = modCollectionNeedsInventory(filters.ownership, inventoryLoaded);

  function pick(key: keyof ModCollectionFilters, event: Event): void {
    onChange({ [key]: (event.currentTarget as HTMLSelectElement).value });
  }

  function clearAll(): void {
    onChange({ slot: "", rarity: "", set: "", source: "", place: "" });
  }

  const selectClass =
    "h-6 cursor-pointer rounded-[var(--radius-md)] border border-[color:var(--ui-control-border)] bg-bg-surface px-1.5 py-0 text-xs leading-none text-text-primary [&_option]:bg-bg-surface [&_option]:text-text-primary";
</script>

<div
  class="mb-2 flex flex-wrap items-end gap-x-5 gap-y-2 rounded-[var(--radius-lg)] border border-[var(--ui-panel-border)] bg-[var(--ui-panel-bg)] px-3 py-2"
  data-mod-collection-bar
>
  <fieldset class="mod-group" data-mod-group="collection">
    <legend class="mod-group-label text-text-muted">{$tr("mods.group.collection")}</legend>
    <SegmentedControl
      value={filters.ownership}
      options={ownershipOptions}
      onChange={(value) => onChange({ ownership: value })}
    />
  </fieldset>

  <fieldset class="mod-group" data-mod-group="mod">
    <legend class="mod-group-label text-text-muted">{$tr("mods.group.mod")}</legend>
    <div class="flex flex-wrap gap-1.5">
      <select
        class={selectClass}
        aria-label={$tr("mods.filter.slot")}
        data-mod-filter="slot"
        value={filters.slot}
        on:change={(event) => pick("slot", event)}
      >
        <option value="">{$tr("mods.filter.anySlot")}</option>
        {#each MOD_SLOTS as slot (slot)}
          <option value={slot}>{$tr(MOD_SLOT_LABEL_KEYS[slot])}</option>
        {/each}
      </select>
      <select
        class={selectClass}
        aria-label={$tr("wiki.col.rarity")}
        data-mod-filter="rarity"
        value={filters.rarity}
        on:change={(event) => pick("rarity", event)}
      >
        <option value="">{$tr("mods.filter.anyRarity")}</option>
        {#each MOD_RARITIES as rarity (rarity)}
          <option value={rarity}>{$tr(MOD_RARITY_LABEL_KEYS[rarity])}</option>
        {/each}
      </select>
      <select
        class={selectClass}
        aria-label={$tr("mods.filter.set")}
        data-mod-filter="set"
        value={filters.set}
        on:change={(event) => pick("set", event)}
      >
        <option value="">{$tr("mods.filter.anySet")}</option>
        {#each options.sets as set (set)}
          <option value={set}>{modSetLabel(set)}</option>
        {/each}
      </select>
    </div>
  </fieldset>

  <fieldset class="mod-group" data-mod-group="source">
    <legend class="mod-group-label text-text-muted">{$tr("mods.group.source")}</legend>
    <div class="flex flex-wrap gap-1.5">
      <select
        class={selectClass}
        aria-label={$tr("common.source")}
        data-mod-filter="source"
        value={filters.source}
        on:change={(event) => pick("source", event)}
      >
        <option value="">{$tr("mods.filter.anySource")}</option>
        {#each MOD_SOURCE_KINDS as kind (kind)}
          <option value={kind}>{$tr(MOD_SOURCE_LABEL_KEYS[kind])}</option>
        {/each}
      </select>
      <select
        class={selectClass}
        aria-label={$tr("common.planet")}
        data-mod-filter="place"
        value={filters.place}
        on:change={(event) => pick("place", event)}
      >
        <option value="">{$tr("settings.fissureAnyPlanet")}</option>
        {#each options.places as place (place)}
          <option value={place}>{place}</option>
        {/each}
      </select>
    </div>
  </fieldset>

  {#if activeCount > 0}
    <button type="button" class="btn-secondary btn-sm" data-mod-filter-clear on:click={clearAll}>
      {$tr("mods.filter.clear", { count: activeCount })}
    </button>
  {/if}

  {#if needsInventory}
    <p class="w-full text-xs text-text-secondary" data-mod-needs-inventory>
      {$tr("mods.ownership.needsInventory")}
    </p>
  {/if}

  {#if setProgress && setProgress.total > 0}
    <p class="w-full text-xs text-text-secondary" data-mod-set-progress>
      {$tr("mods.setProgress", {
        set: modSetLabel(setProgress.set),
        owned: setProgress.owned,
        total: setProgress.total,
      })}
    </p>
  {/if}
</div>

<style>
  .mod-group {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .mod-group-label {
    padding: 0;
    margin-bottom: 0.25rem;
    font-size: 0.65rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
</style>
