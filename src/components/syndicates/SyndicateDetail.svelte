<script lang="ts">
  import { onMount } from "svelte";
  import type { SyndicateWikiEntry } from "../../../config/shared/syndicateWikiTypes.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { formatNumber } from "../../lib/format.js";
  import { dailyCapInfo, detailSections } from "../../lib/syndicates/detail.js";
  import { inventoryData, inventoryModifiedAt } from "../../stores/data.js";
  import { syndicateWiki } from "../../stores/syndicateWiki.js";
  import { resolveSection, showSection, syndicateSection } from "../../stores/syndicatesRoute.js";
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";
  import { activeItem } from "../../stores/modals.js";
  import HeaderTabs from "../HeaderTabs.svelte";
  import DetailHeader from "./DetailHeader.svelte";
  import DetailOverview from "./DetailOverview.svelte";
  import DetailRanks from "./DetailRanks.svelte";
  import DetailOfferings from "./DetailOfferings.svelte";
  import DetailVendor from "./DetailVendor.svelte";

  let {
    card,
    entry,
    today,
    resetIn,
    onBack,
  }: {
    card: SyndicateCard;
    entry: SyndicateWikiEntry;
    today: number;
    resetIn: string;
    onBack: () => void;
  } = $props();

  let back: HTMLButtonElement;
  const daily = $derived(dailyCapInfo(entry, $inventoryData, today, $inventoryModifiedAt));
  const sections = $derived(detailSections(entry, $syndicateWiki.data?.vendors ?? []));
  const section = $derived(resolveSection(sections, $syndicateSection));
  const tabs = $derived(
    sections.map((key) => ({
      key,
      label: $tr(`syndicates.section.${key}`, {
        count: formatNumber(entry.offerings.length, $locale),
      }),
    })),
  );
  function select(key: string) {
    const next = sections.find((value) => value === key);
    if (!next) return;
    const content = document.getElementById("content");
    if (content) content.scrollTop = 0;
    showSection(next);
  }

  function navigate(event: KeyboardEvent) {
    const index = sections.indexOf(section);
    const last = sections.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
        next = index === 0 ? last : index - 1;
        break;
      case "ArrowRight":
        next = index === last ? 0 : index + 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    select(sections[next]);
    document.getElementById(`syndicate-tab-${sections[next]}`)?.focus();
  }

  function modalOpen() {
    return $activeItem || document.querySelector('[role="dialog"]');
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.repeat || event.defaultPrevented || modalOpen()) return;
    event.preventDefault();
    onBack();
  }

  function mouseBack(event: MouseEvent) {
    if (event.button !== 3 || event.defaultPrevented || modalOpen()) return;
    event.preventDefault();
    onBack();
  }

  onMount(() => {
    if (!modalOpen()) back.focus({ preventScroll: true });
    // Check before App's bubbling Escape listener can clear activeItem.
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("mouseup", mouseBack);
    window.addEventListener("auxclick", mouseBack);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("mouseup", mouseBack);
      window.removeEventListener("auxclick", mouseBack);
    };
  });
</script>

<div data-syndicate-detail={card.tag} class="flex flex-col gap-4">
  <button
    bind:this={back}
    type="button"
    data-syndicate-back
    onclick={onBack}
    class="cursor-pointer self-start text-sm text-text-secondary hover:text-accent"
  >
    ← {$tr("common.syndicates")}
  </button>
  <DetailHeader {entry} {card} {resetIn} {daily} />
  <div
    role="tablist"
    tabindex="-1"
    aria-label={card.name}
    onkeydown={navigate}
    class="sticky top-0 z-10 border-b border-border-subtle bg-bg-surface"
  >
    <HeaderTabs
      options={tabs}
      activeKey={section}
      onSelect={select}
      tabAttribute="data-syndicate-section-tab"
      idPrefix="syndicate-tab-"
      controls="syndicate-panel"
      tabRole
    />
  </div>
  <div
    role="tabpanel"
    id="syndicate-panel"
    aria-labelledby="syndicate-tab-{section}"
    tabindex="0"
    data-syndicate-section={section}
  >
    {#if section === "overview"}
      <DetailOverview {entry} {card} {daily} {resetIn} />
    {:else if section === "ranks"}
      <DetailRanks {entry} {card} />
    {:else if section === "offerings"}
      <DetailOfferings {entry} {card} />
    {:else if section === "vendor" && $syndicateWiki.data}
      <DetailVendor data={$syndicateWiki.data} tag={entry.tag} />
    {/if}
  </div>
</div>

<style>
  #syndicate-panel {
    container-type: inline-size;
  }
  #syndicate-panel :global(.syndicate-wares) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.25rem 1rem;
  }
  @container (min-width: 1400px) {
    #syndicate-panel :global(.syndicate-wares) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
