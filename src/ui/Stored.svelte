<script lang="ts">
  import { onMount } from 'svelte';
  import { collect, takeIn } from '../app/progress.ts';
  import { saveFile } from '../app/save-file.ts';
  import { flightsOf, readEntry } from '../game/logbook.ts';
  import { allFlights, removeFlights } from '../platform/records.ts';
  import { removePack, type StoredPack, storedPacks } from '../platform/data-store.ts';
  import { PACKS } from '../platform/packs.ts';

  interface Props {
    /** A flight goes on behind this page: nothing may change under it. */
    flying: boolean;
    /** Something new has come in. */
    onchanged: () => void;
  }
  let { flying, onchanged }: Props = $props();

  /** What came of the last file. */
  let news = $state('');
  async function saveAll() {
    const save = await collect().catch(() => null);
    if (!save) return void (news = 'The storage of this browser does not answer.');
    saveFile(
      new Blob([JSON.stringify(save)], { type: 'application/json' }),
      'skyrenity-save',
      'json',
    );
    news = 'Saved. Keep the file somewhere safe.';
  }
  async function loadAll(file: File | undefined) {
    if (!file) return;
    // Thousands of flights with their ghosts stay far below this.
    const text = file.size < 60e6 ? await file.text() : '';
    const found = await takeIn(text).catch(() => 'full' as const);
    if (found === 'full') news = 'The storage of this browser is full, so nothing was taken over.';
    else if (found === 'newer')
      news = 'This file needs a newer version. Reload the page, then try again.';
    else if (!found) news = 'This is no saved file of Skyrenity.';
    else {
      const some = (n: number, one: string) => `${n || 'No'} new ${n === 1 ? one : `${one}s`}`;
      const known = found.known
        ? `, ${found.known} ${found.known === 1 ? 'was' : 'were'} here already`
        : '';
      const settings = found.settings ? ' The newer settings were taken over.' : '';
      news = `${some(found.flights, 'flight')}${known}.${settings}`;
      await look();
      onchanged();
    }
  }

  let packs = $state<StoredPack[]>([]);
  let flights = $state<string[]>([]);
  /** Asked once more, because flights cannot be loaded again. */
  let sure = $state(false);
  const day = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' });

  async function look() {
    const raw = await allFlights().catch(() => []);
    flights = flightsOf(raw.flatMap((r) => readEntry(r) ?? [])).map((f) => f.id);
    packs = (await storedPacks().catch(() => [])).filter((p) => p.files > 0);
  }

  async function remove(name: string) {
    await removePack(name).catch(() => {});
    await look();
  }

  async function removeAll() {
    if (!sure) return void (sure = true);
    sure = false;
    await removeFlights(flights).catch(() => {});
    await look();
    onchanged();
  }
  onMount(look);
</script>

<fieldset>
  <legend>All you have made, in one file</legend>
  <div class="pack">
    <span>
      <b>Save to a file</b>
      <small>Flights, licenses, medals, settings, and the flight that waits</small>
    </span>
    <button type="button" onclick={saveAll}>Save</button>
  </div>
  <div class="pack">
    <span>
      <b>Load a file</b>
      <small>
        {flying ? 'End the flight first' : 'Joins it with what is here; nothing gets lost'}
      </small>
    </span>
    <label class={[flying && 'off']}>
      Load
      <input
        type="file"
        accept=".json,application/json"
        disabled={flying}
        aria-label="Load a file with saved flights"
        onchange={(e) => {
          void loadAll(e.currentTarget.files?.[0]);
          e.currentTarget.value = '';
        }}
      />
    </label>
  </div>
  <p class="aside" role="status">{news}</p>
</fieldset>
{#if flights.length && !flying}
  <fieldset>
    <legend>Your flights</legend>
    <div class="pack">
      <span>
        <b>{flights.length === 1 ? 'One flight' : `${flights.length} flights`}</b>
        <small
          >{sure
            ? 'They cannot be brought back. Save them to a file first, if in doubt.'
            : 'With every landing, lesson, medal and license'}</small
        >
      </span>
      <button type="button" onclick={removeAll}>{sure ? 'Remove for good' : 'Remove'}</button>
    </div>
  </fieldset>
{/if}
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
      What you have flown over loads faster next time and works without a connection. Your flights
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
  button,
  label {
    position: relative;
    flex: none;
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
  button:hover,
  label:hover {
    background: var(--field);
  }
  label:focus-within {
    outline: 2px solid var(--amber);
    outline-offset: 2px;
  }
  label input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }
  .off {
    opacity: 0.5;
    cursor: default;
  }
  .aside {
    color: var(--quiet);
  }
</style>
