<script lang="ts">
  import { onMount } from "svelte";
  import { tr } from "../../lib/i18n.js";
  import type { SyndicateCard } from "../../lib/syndicates/overview.js";
  import { activeItem } from "../../stores/modals.js";
  import ThemedPanel from "../ThemedPanel.svelte";
  import SyndicateSummary from "./SyndicateSummary.svelte";
  import SyndicatePlanner from "./SyndicatePlanner.svelte";

  let {
    card,
    resetIn,
    onBack,
  }: {
    card: SyndicateCard;
    resetIn: string;
    onBack: () => void;
  } = $props();

  let back: HTMLButtonElement;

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
  <ThemedPanel className="flex flex-col gap-3 p-4 text-sm text-text-secondary tabular-nums">
    <SyndicateSummary {card} {resetIn} size={72}>
      <h2 class="m-0 text-xl font-semibold text-text-heading">{card.name}</h2>
    </SyndicateSummary>
  </ThemedPanel>
  <SyndicatePlanner tag={card.tag} />
</div>
