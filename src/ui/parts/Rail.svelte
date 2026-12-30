<script lang="ts" generics="T extends string">
  import Icon, { type IconName } from './Icon.svelte';

  interface Props {
    /** Name of the whole list, for screen readers. */
    label: string;
    parts: readonly { id: T; name: string; icon: IconName }[];
    open: T;
    onopen: (id: T) => void;
    /** Shows a house at the head of the rail that leads to the home page. */
    onhome?: () => void;
  }
  let { label, parts, open, onopen, onhome }: Props = $props();
</script>

<div class="rail panel" role="group" aria-label={label}>
  {#if onhome}
    <button type="button" class="house" aria-label="Home" onclick={onhome}>
      <Icon name="home" />
      <span class="name" aria-hidden="true">Home</span>
    </button>
  {/if}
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
