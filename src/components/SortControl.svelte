<script lang="ts">
  import SortDirectionIcon from "./SortDirectionIcon.svelte";
  import { tr } from "../lib/i18n.js";
  import type { SortDirection } from "../types/filters.js";

  interface Props {
    value: string;
    options: ReadonlyArray<readonly [string, string]>;
    direction: SortDirection;
    onSelect: (value: string) => void;
    onToggleDirection: () => void;
    label?: string;
    disabledOptions?: ReadonlySet<string> | readonly string[];
    optionTitles?: Record<string, string | undefined>;
    title?: string;
  }

  let {
    value,
    options,
    direction,
    onSelect,
    onToggleDirection,
    label = $tr("common.sort"),
    disabledOptions,
    optionTitles,
    title,
  }: Props = $props();

  const disabledValues = $derived(new Set(disabledOptions));

  function onChange(event: Event): void {
    onSelect((event.currentTarget as HTMLSelectElement).value);
  }
</script>

<div class="shared-sort-controls">
  <span class="shared-sort-label">{label}</span>
  <div class="sort-control">
    <select class="shared-filter-select sort-control-select" {value} {title} onchange={onChange}>
      {#each options as [key, text] (key)}
        <option value={key} disabled={disabledValues.has(key)} title={optionTitles?.[key]}>
          {text}
        </option>
      {/each}
    </select>
    <button
      type="button"
      class="sort-control-direction"
      onclick={onToggleDirection}
      title={direction === "asc" ? $tr("common.sortLowToHigh") : $tr("common.sortHighToLow")}
      aria-label={direction === "asc"
        ? $tr("common.sortDirectionAscending")
        : $tr("common.sortDirectionDescending")}
    >
      <SortDirectionIcon asc={direction === "asc"} />
    </button>
  </div>
</div>
