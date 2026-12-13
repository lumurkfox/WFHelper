<script lang="ts">
  import type { Translator } from "../../lib/i18n.js";
  import { SAFETY_REASON_KEYS } from "../../lib/inventory/safetyRules.js";
  import { FIELD_CLASS } from "./fieldStyles.js";

  interface Props {
    t: Translator;
    spareDefault: number;
    disabled: boolean;
    changeSpareDefault: (event: Event) => void;
    resetSafetySettings: () => Promise<void>;
  }

  let { t, spareDefault, disabled, changeSpareDefault, resetSafetySettings }: Props = $props();
</script>

<div
  id="workbench-protection"
  data-workbench-protection-drawer
  class="flex max-h-[35vh] shrink-0 flex-wrap items-start gap-4 overflow-y-auto border-b border-border px-4 py-3"
>
  <div class="flex basis-60 flex-col">
    <label class="flex items-center gap-2 text-xs text-text-muted">
      {t("workbench.safety.spareDefault")}
      <input
        class="{FIELD_CLASS} w-16 text-right"
        type="number"
        min="0"
        value={spareDefault}
        {disabled}
        aria-describedby="workbench-spare-hint"
        data-workbench-spare-default
        onchange={changeSpareDefault}
      />
    </label>
    <p id="workbench-spare-hint" class="m-0 mt-1 text-xs text-text-muted">
      {t("workbench.safety.spareDefaultHint")}
    </p>
    <button
      type="button"
      class="btn-danger btn-sm mt-2 self-start"
      {disabled}
      data-workbench-safety-reset
      onclick={resetSafetySettings}
    >
      {t("workbench.safety.reset")}
    </button>
  </div>
  <section
    class="flex-1 basis-80 rounded-[var(--radius-md)] border border-border bg-surface-card p-3"
    data-workbench-legend
  >
    <h3
      class="m-0 mb-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-text-secondary"
    >
      {t("workbench.safety.legend")}
    </h3>
    <ul class="m-0 grid gap-x-3 gap-y-1 text-xs text-text-secondary sm:grid-cols-2">
      {#each SAFETY_REASON_KEYS as reasonKey (reasonKey)}
        <li>{t(reasonKey, { count: 1 })}</li>
      {/each}
    </ul>
  </section>
</div>
