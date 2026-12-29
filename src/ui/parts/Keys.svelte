<script lang="ts">
  import { PAD_NAMES, type PadMaker } from '../../data/pad-names.ts';

  /** Words with keys in brackets: `Hold [W]`. With a controller they name its buttons. */
  let { text, hands = 'keys' }: { text: string; hands?: 'keys' | PadMaker } = $props();
  const parts = $derived(text.split(/\[(.+?)\]/));
  const name = (key: string) => (hands === 'keys' ? key : (PAD_NAMES[hands][key] ?? key));
</script>

{#each parts as p, k (k)}{#if k % 2}<kbd>{name(p)}</kbd>{:else}{p}{/if}{/each}

<style>
  kbd {
    display: inline-block;
    min-width: 1.6em;
    padding: 0 0.4em 1px;
    border: 1px solid #fff8ec66;
    border-radius: 5px;
    font: inherit;
    font-weight: 600;
    line-height: 1.3;
    text-align: center;
  }
</style>
