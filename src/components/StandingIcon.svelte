<!-- The in-game standing banner: a hanging flag with a slanted foot and the
     six-node standing emblem cut out of it, so it reads on any background in
     the current text colour. -->
<script lang="ts">
  interface Props {
    class?: string;
  }

  let { class: className = "h-[1.35em] w-[1.35em] shrink-0" }: Props = $props();
  const uid = $props.id();
  const maskId = `standing-icon-cutout-${uid}`;
</script>

<svg class={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <mask id={maskId}>
    <rect width="16" height="16" fill="white" />
    <g stroke="black" stroke-width="0.4" fill="none">
      <path d="M8 5.6l1.73 1v2L8 9.6l-1.73-1v-2z" />
      <path d="M8 5.6v4M6.27 6.6l3.46 2M9.73 6.6l-3.46 2" />
    </g>
    <g fill="black">
      <circle cx="8" cy="5.6" r="0.52" />
      <circle cx="9.73" cy="6.6" r="0.52" />
      <circle cx="9.73" cy="8.6" r="0.52" />
      <circle cx="8" cy="9.6" r="0.52" />
      <circle cx="6.27" cy="8.6" r="0.52" />
      <circle cx="6.27" cy="6.6" r="0.52" />
    </g>
  </mask>
  <rect x="4.2" y="0.6" width="7.6" height="1.2" rx="0.3" fill-opacity="0.6" />
  <path d="M4.9 2.2h6.2v11Q8.4 13.9 4.9 15.5z" mask="url(#{maskId})" />
</svg>
