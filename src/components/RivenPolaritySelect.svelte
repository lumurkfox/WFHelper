<script lang="ts">
  import { RIVEN_POLARITIES } from "../../config/shared/marketAlertTypes.js";
  import { tr } from "../lib/i18n.js";
  import RivenPolarityIcon from "./RivenPolarityIcon.svelte";

  const POLARITY_NAMES: Readonly<Record<string, string>> = {
    madurai: "Madurai",
    naramon: "Naramon",
    vazarin: "Vazarin",
  };

  let {
    value = $bindable(""),
    className = "",
  }: {
    value?: string;
    className?: string;
  } = $props();

  let open = $state(false);
  let root = $state<HTMLElement | null>(null);

  const selectedLabel = $derived(value ? (POLARITY_NAMES[value] ?? value) : $tr("filters.any"));

  function select(next: string): void {
    value = next;
    open = false;
  }

  function onWindowKey(event: KeyboardEvent): void {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    open = false;
  }

  function onWindowPointerDown(event: PointerEvent): void {
    if (!open) return;
    const target = event.target instanceof Node ? event.target : null;
    if (target && root?.contains(target)) return;
    open = false;
  }
</script>

<svelte:window onkeydown={onWindowKey} onpointerdown={onWindowPointerDown} />

<div bind:this={root} class="relative {className}">
  <button
    type="button"
    class="flex h-9 w-full min-w-[116px] cursor-pointer items-center gap-1.5 rounded-[var(--radius-md)] border border-[color:var(--ui-control-border)] bg-[var(--ui-control-bg)] px-2.5 text-left text-sm text-text-primary outline-none transition-[border-color,box-shadow,background] duration-150 focus:border-accent-dim"
    aria-haspopup="listbox"
    aria-expanded={open}
    data-polarity-select-trigger
    onclick={() => (open = !open)}
  >
    {#if value}
      <RivenPolarityIcon polarity={value} size={14} className="shrink-0 object-contain" />
    {/if}
    <span class="min-w-0 flex-1 truncate">{selectedLabel}</span>
    <span class="shrink-0 text-[10px] text-text-muted" aria-hidden="true">▾</span>
  </button>

  {#if open}
    <div
      role="listbox"
      class="absolute left-0 right-0 top-full z-50 mt-0.5 flex flex-col overflow-hidden rounded-[var(--radius-md)] border border-border-strong bg-bg-raised py-1"
      data-polarity-select-menu
    >
      <button
        type="button"
        role="option"
        aria-selected={value === ""}
        class="flex w-full cursor-pointer items-center gap-1.5 border-0 px-2.5 py-1.5 text-left font-body text-sm hover:bg-bg-hover hover:text-accent {value ===
        ''
          ? 'bg-surface-selected text-accent'
          : 'bg-transparent text-text-primary'}"
        onclick={() => select("")}
      >
        <span>{$tr("filters.any")}</span>
      </button>
      {#each RIVEN_POLARITIES as pol (pol)}
        <button
          type="button"
          role="option"
          aria-selected={value === pol}
          class="flex w-full cursor-pointer items-center gap-1.5 border-0 px-2.5 py-1.5 text-left font-body text-sm hover:bg-bg-hover hover:text-accent {value ===
          pol
            ? 'bg-surface-selected text-accent'
            : 'bg-transparent text-text-primary'}"
          data-polarity-option={pol}
          onclick={() => select(pol)}
        >
          <RivenPolarityIcon polarity={pol} size={14} className="shrink-0 object-contain" />
          <span>{POLARITY_NAMES[pol] ?? pol}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>
