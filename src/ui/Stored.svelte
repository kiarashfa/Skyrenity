<script lang="ts">
  import { onMount } from 'svelte';
  import { removePack, type StoredPack, storedPacks } from '../platform/data-store.ts';
  import { PACKS } from '../platform/packs.ts';

  let packs = $state<StoredPack[]>([]);
  const day = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' });

  async function look() {
    packs = (await storedPacks().catch(() => [])).filter((p) => p.files > 0);
  }

  async function remove(name: string) {
    await removePack(name).catch(() => {});
    await look();
  }

  onMount(look);
</script>

{#if packs.length}
  <fieldset>
    <legend>Kept on this computer</legend>
    {#each packs as p (p.name)}
      <div class="pack">
        <span>
          <b>{PACKS[p.name]?.title ?? p.name}</b>
          <small>
            {(p.bytes / 1e6).toFixed(0)} MB, last used {day.format(p.used)}
          </small>
        </span>
        <button type="button" onclick={() => remove(p.name)}>Remove</button>
      </div>
    {/each}
    <p class="aside">
      What you have flown over loads faster next time and works without a connection. Saved flights
      and settings are not touched.
    </p>
  </fieldset>
{/if}

<style>
  fieldset {
    margin: 1.25rem 0;
  }
  legend {
    margin-bottom: 0.4rem;
    color: var(--quiet);
  }
  .pack {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.55rem 0;
    border-top: 1px solid var(--line);
  }
  small {
    display: block;
    color: var(--quiet);
  }
  button {
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
  .aside {
    color: var(--quiet);
  }
</style>
