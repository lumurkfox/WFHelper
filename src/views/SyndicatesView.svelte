<script lang="ts">
  import { onMount, tick } from "svelte";
  import HeaderTabs from "../components/HeaderTabs.svelte";
  import SearchBox from "../components/SearchBox.svelte";
  import SyndicateCard from "../components/syndicates/SyndicateCard.svelte";
  import { loadEnemyInfo } from "../lib/enemies/enemyInfoLazy.js";
  import { clockStore } from "../lib/timers.js";
  import {
    alignedPoolStrip,
    buildSyndicateCard,
    filterSyndicates,
    tabCounts,
    type SyndicateTab,
  } from "../lib/syndicates/overview.js";
  import { ensureSyndicateWiki, syndicateWiki } from "../stores/syndicateWiki.js";
  import { DAY_MS, formatNumber, formatTimeRemaining, nextDailyResetUtc } from "../lib/format.js";
  import { locale, tr } from "../lib/i18n.js";
  import { inventoryData, inventoryModifiedAt } from "../stores/data.js";
  import { clearSyndicateGoals, syndicateGoals } from "../stores/syndicateGoals.js";
  import { pendingSubtabNavigation } from "../stores/navigationHotkeys.js";
  import {
    openSyndicate,
    overviewPosition,
    resolveSyndicate,
    showSyndicate,
  } from "../stores/syndicatesRoute.js";
  import SyndicateDetail from "../components/syndicates/SyndicateDetail.svelte";
  import ThemedButton from "../components/ThemedButton.svelte";
  import ThemedPanel from "../components/ThemedPanel.svelte";

  onMount(() => {
    void ensureSyndicateWiki();
  });

  function asTab(key: string | null): SyndicateTab {
    return key === "openWorlds" || key === "other" ? key : "aligned";
  }

  let tab = $state(asTab(localStorage.getItem("syndicates-tab")));
  function setTab(key: string) {
    tab = asTab(key);
    try {
      localStorage.setItem("syndicates-tab", tab);
    } catch {
      // The preference is optional.
    }
  }

  $effect(() => {
    const pending = $pendingSubtabNavigation;
    if (pending?.view === "syndicates") {
      pendingSubtabNavigation.set(null);
      setTab(pending.subtab);
      showSyndicate(null);
    }
  });

  const inv = $derived($inventoryData);
  const clock = clockStore(1000);
  const resetAt = $derived(nextDailyResetUtc(new Date($clock)).getTime());
  const resetIn = $derived(formatTimeRemaining(new Date(resetAt), $clock));
  let query = $state(overviewPosition().query);
  const entries = $derived($syndicateWiki.data?.syndicates ?? []);
  const selected = $derived(resolveSyndicate(entries, $openSyndicate));
  $effect(() => {
    if ($syndicateWiki.status === "ready" && $openSyndicate !== null && !selected) {
      showSyndicate(null);
    }
  });
  const counts = $derived(tabCounts(entries));
  const tabs = $derived([
    {
      key: "aligned",
      label: $tr("syndicates.alignedTab", { count: formatNumber(counts.aligned, $locale) }),
    },
    {
      key: "openWorlds",
      label: $tr("syndicates.openWorldsTab", { count: formatNumber(counts.openWorlds, $locale) }),
    },
    {
      key: "other",
      label: $tr("syndicates.otherTab", { count: formatNumber(counts.other, $locale) }),
    },
  ]);
  const kahlName = $derived($tr("syndicates.kahlName"));
  const matches = $derived(filterSyndicates(entries, tab, query, kahlName));
  // Only the countdown changes between UTC resets.
  const today = $derived(resetAt - DAY_MS);
  const pool = $derived(
    tab === "aligned" && !query.trim() ? alignedPoolStrip(inv, today, $inventoryModifiedAt) : null,
  );
  let lookup = $state<Awaited<ReturnType<typeof loadEnemyInfo>>["findEnemyByType"]>();
  const cards = $derived(
    (selected ? [selected] : matches).map((entry) =>
      buildSyndicateCard(entry, inv, today, { mtime: $inventoryModifiedAt, lookup, kahlName }),
    ),
  );
  const needsCodex = $derived(
    cards.some((card) => card.kind === "rankless" && card.target?.enemyTypes.length),
  );
  $effect(() => {
    if (!needsCodex || lookup) return;
    void loadEnemyInfo()
      .then((module) => {
        lookup = module.findEnemyByType;
      })
      .catch(() => {
        // Keep the generic synthesis label if the optional Codex chunk fails.
      });
  });

  function openDetail(tag: string) {
    const content = document.getElementById("content");
    showSyndicate(tag, query, content?.scrollTop);
    if (content) content.scrollTop = 0;
  }

  async function back() {
    const tag = $openSyndicate;
    if (!tag) return;
    const { scrollTop } = overviewPosition();
    showSyndicate(null);
    await tick();
    const content = document.getElementById("content");
    if (!content) return;
    content.scrollTop = scrollTop;
    content
      .querySelector<HTMLButtonElement>(`[data-syndicate-card="${CSS.escape(tag)}"] button`)
      ?.focus({ preventScroll: true });
  }
</script>

<section class="view active" data-syndicates-view>
  {#if selected}
    <SyndicateDetail entry={selected} card={cards[0]} {today} {resetIn} onBack={back} />
  {:else}
    <div class="view-header">
      <div>
        <h2>{$tr("common.syndicates")}</h2>
        <span class="text-sm text-text-secondary"
          >{$tr(inv ? "syndicates.overviewHint" : "syndicates.wikiHint")}</span
        >
      </div>
      <div class="flex flex-wrap items-center gap-2">
        {#if Object.keys($syndicateGoals).length}
          <ThemedButton onClick={clearSyndicateGoals}>{$tr("syndicates.clearGoals")}</ThemedButton>
        {/if}
        <SearchBox
          bind:value={query}
          placeholder={$tr("syndicates.search")}
          class="w-64 max-w-full"
        />
      </div>
    </div>

    {#if $syndicateWiki.status === "error"}
      <div class="flex items-center gap-3" role="alert">
        {$tr("syndicates.loadError")}
        <ThemedButton onClick={ensureSyndicateWiki}>{$tr("common.retry")}</ThemedButton>
      </div>
    {:else if $syndicateWiki.status !== "ready"}
      <p role="status">{$tr("syndicates.loading")}</p>
    {:else}
      <div class="mb-3 flex border-b border-border-subtle">
        <HeaderTabs options={tabs} activeKey={tab} onSelect={setTab} />
      </div>
      {#if pool}
        <ThemedPanel className="mb-3 px-4 py-2 text-sm tabular-nums">
          <span class:text-text-muted={pool.spent} class:text-text-heading={!pool.spent}>
            {$tr("syndicates.sharedPool", {
              amount: pool.remaining.toLocaleString($locale),
              time: resetIn,
            })}
          </span>
        </ThemedPanel>
      {/if}
      {#if !cards.length && query.trim()}
        <div class="flex flex-wrap items-center gap-3 [overflow-wrap:anywhere]" role="status">
          {$tr("syndicates.noMatches", { query: query.trim() })}
          <ThemedButton onClick={() => (query = "")}>{$tr("syndicates.clear")}</ThemedButton>
        </div>
      {:else}
        <div class="overview-grid grid auto-rows-fr gap-3" data-count={cards.length}>
          {#each cards as card (card.tag)}
            <SyndicateCard {card} {resetIn} onOpen={openDetail} />
          {/each}
        </div>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .overview-grid {
    grid-template-columns: repeat(auto-fill, minmax(20rem, 1fr));
  }
  section {
    container-type: inline-size;
  }

  /* Keep the full tabs balanced as more columns fit. */
  @container (61.5rem <= width < 82.25rem) {
    .overview-grid[data-count="4"] {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @container (min-width: 82.25rem) {
    .overview-grid[data-count="6"] {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .overview-grid[data-count="4"],
    .overview-grid[data-count="12"] {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
</style>
