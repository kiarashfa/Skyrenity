<script lang="ts">
  /** Words with keys in brackets: `Hold [W]`. */
  let { text }: { text: string } = $props();
  const parts = $derived(text.split(/\[(.+?)\]/));
</script>

{#each parts as p, k (k)}{#if k % 2}<kbd>{p}</kbd>{:else}{p}{/if}{/each}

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
