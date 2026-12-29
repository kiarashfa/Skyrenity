<script lang="ts" module>
  import type { FlightSetup } from '../app/flight-link.ts';
  import type { Ghost } from '../game/ghost.ts';

  export interface Sharing {
    title: string;
    /** What the link opens, in a few words. */
    text: string;
    setup: FlightSetup;
    /** The own run, when there is one. */
    ghost: Ghost | null;
    points: number | null;
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { flightFile, LONGEST, writeFlight } from '../app/flight-link.ts';
  import { saveFile } from '../app/save-file.ts';
  import Pick from './parts/Pick.svelte';

  interface Props {
    sharing: Sharing;
    /** Address of the page that opens flights. */
    address: string;
    ondone: () => void;
  }
  let { sharing: s, address, ondone }: Props = $props();

  let along = $state(true);
  let flight = $state('');
  let copied = $state(false);
  let failed = $state(false);
  let field = $state<HTMLInputElement>();
  let main = $state<HTMLButtonElement>();

  const long = $derived(address.length + 1 + flight.length > LONGEST);
  const clock = (t: number) =>
    `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  $effect(() => {
    const ghost = along ? s.ghost : null;
    let mine = true;
    copied = failed = false;
    void writeFlight(s.setup, ghost, ghost ? s.points : null).then((text) => {
      if (mine) flight = text;
    });
    return () => (mine = false);
  });
  onMount(() => main?.focus({ preventScroll: true }));

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${address}#${flight}`);
      copied = true;
    } catch {
      // Without leave to write there, the link is marked, ready for the keys.
      failed = true;
      field?.focus();
      field?.select();
    }
  }
  const keep = () =>
    saveFile(
      new Blob([flightFile(flight)], { type: 'application/json' }),
      'skyrenity-shared',
      'json',
    );
</script>

<div class="dim"></div>
<div class="share panel" role="dialog" aria-label={s.title} data-layer>
  <h2>{s.title}</h2>
  <p>{s.text}</p>
  {#if s.ghost}
    <Pick
      name="Ghost"
      tip="Whoever opens it flies against you"
      value={along}
      options={[
        { id: true, name: `Your run, ${clock(s.ghost.end)}` },
        { id: false, name: 'None' },
      ]}
      onpick={(v) => (along = v)}
    />
  {/if}
  {#if long}
    <p>This run is too long for a link. Send it as a file: it opens with a drop on the map.</p>
  {:else}
    <input
      type="text"
      readonly
      aria-label="Link"
      value={flight ? `${address}#${flight}` : ''}
      bind:this={field}
      onfocus={(e) => e.currentTarget.select()}
    />
  {/if}
  <div class="acts">
    {#if !long}
      <button
        type="button"
        class="go"
        data-first
        bind:this={main}
        disabled={!flight}
        onclick={copy}
      >
        {copied ? 'Copied' : 'Copy link'}
      </button>
    {/if}
    <button
      type="button"
      class={long ? 'go' : 'plain'}
      data-first={long || undefined}
      disabled={!flight}
      onclick={keep}>Save as a file</button
    >
    <button type="button" class="plain" onclick={ondone}>Close</button>
  </div>
  <p class="small" role="status">
    {copied
      ? 'The link is ready to paste.'
      : failed
        ? 'Press Ctrl and C to copy it.'
        : 'The whole flight is in the link. Nothing is stored online.'}
  </p>
</div>

<style>
  .dim {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: #0b111466;
  }
  .share {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 6;
    width: 460px;
    max-width: calc(100% - 28px);
    padding: 21px 22px 20px;
    translate: -50% -50%;
  }
  .share > * + * {
    margin-top: 10px;
  }
  .share :global(.set) {
    margin-right: -4px;
    margin-left: -11px;
  }
  input {
    width: 100%;
    height: 41px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--r-item);
    background: var(--field);
    color: inherit;
    font: inherit;
    font-size: 15px;
    text-overflow: ellipsis;
    -webkit-user-select: text;
    user-select: text;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
    margin-top: 16px;
  }
  .acts button {
    padding: 8px 17px 10px;
    border-radius: var(--r-button);
    font-size: 17px;
  }
  .acts .go {
    min-width: 116px;
  }
  .small {
    color: var(--soft);
    font-size: 15px;
  }
</style>
