<script lang="ts" generics="T extends string">
  import Icon, { type IconName } from './Icon.svelte';

  interface Props {
    /** Name of the whole list, for screen readers. */
    label: string;
    parts: readonly { id: T; name: string; icon: IconName }[];
    open: T;
    onopen: (id: T) => void;
  }
  let { label, parts, open, onopen }: Props = $props();
</script>

<div class="rail panel" role="group" aria-label={label}>
  {#each parts as p (p.id)}
    <button
      type="button"
      aria-label={p.name}
      aria-pressed={open === p.id}
      onclick={() => onopen(p.id)}
    >
      <Icon name={p.icon} />
      <span class="name" aria-hidden="true">{p.name}</span>
    </button>
  {/each}
</div>
