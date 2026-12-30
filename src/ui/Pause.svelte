<script lang="ts">
  import { SKY_LIST } from '../data/skies.ts';
  import { HELP, type Help, type HelpLevel, levelOf } from '../sim/flight/help.ts';
  import type { WeatherChoice } from '../world/own-weather.ts';
  import Pick from './parts/Pick.svelte';
  import Sun from './Sun.svelte';

  interface Props {
    base: string;
    hour: number;
    weather: WeatherChoice;
    help: Help;
    news: string;
    onresume: () => void;
    onagain: () => void;
    /** Seconds one can go back. */
    past: number;
    onback: (seconds: number) => void;
    onwatch: () => void;
    onphoto: () => void;
    /** Null in a lesson: its beginning is no place on the map. */
    onshare: (() => void) | null;
    /** Name of the page this flight came from. */
    home: string;
    /** The weather, hour and help of a challenge belong to it. */
    fixed: boolean;
    /** In a lesson: this step once more. */
    onstep: (() => void) | null;
    /** Lists that lie over the flight, and whether they are open. */
    lists: { checklist: boolean; stations: boolean; failures: boolean };
    onlist: (list: 'checklist' | 'stations' | 'failures', on: boolean) => void;
    /** Keeps the flight for later; null when it cannot be. */
    onkeep: (() => void) | null;
    onsettings: () => void;
    onend: () => void;
    /** Shows the last landing, or null when there was none. */
    ondebrief: (() => void) | null;
    onhour: (hour: number) => void;
    onweather: (choice: WeatherChoice) => void;
    onhelp: (help: Help) => void;
  }
  let p: Props = $props();

  const LISTS = [
    { id: 'checklist', name: 'Checklist' },
    { id: 'stations', name: 'Stations' },
    { id: 'failures', name: 'Failures' },
  ] as const;
  const skies = [
    ...SKY_LIST.map(({ id, name }) => ({ id: id as string, name: name as string })),
    { id: 'live', name: 'Live weather' },
    { id: 'own', name: 'Your own' },
  ];
  const sky = $derived(p.weather.source === 'preset' ? p.weather.id : p.weather.source);
  const change = (id: string) =>
    p.onweather(
      id === 'live' || id === 'own'
        ? { ...p.weather, source: id }
        : { ...p.weather, source: 'preset', id: id as WeatherChoice['id'] },
    );
  const levels: { id: HelpLevel; name: string }[] = [
    { id: 'relaxed', name: 'Relaxed' },
    { id: 'assisted', name: 'Assisted' },
    { id: 'real', name: 'Real' },
  ];
</script>

<div class="veil"></div>
<div class="menu panel" role="dialog" aria-label="Paused">
  <h2>Paused</h2>
  <button type="button" class="item" data-first onclick={p.onresume}>Fly on<kbd>P</kbd></button>
  <button type="button" class="item" onclick={p.onagain}>Start again<kbd>R</kbd></button>
  {#if p.onstep}
    <button type="button" class="item" onclick={p.onstep}>This step again</button>
  {/if}
  {#if p.past > 5}
    <div class="back" role="group" aria-label="Go back in time">
      <span>Go back</span>
      {#each [10, 30, 60].filter((s, k) => !k || p.past > s * 0.6) as s (s)}
        <button
          type="button"
          class="item"
          aria-label={`Go back ${s} seconds`}
          onclick={() => p.onback(s)}>{s} s</button
        >
      {/each}
    </div>
    <button type="button" class="item" onclick={p.onwatch}>Watch the flight</button>
  {/if}
  <button type="button" class="item" onclick={p.onphoto}>Take a picture</button>
  {#if p.ondebrief}
    <button type="button" class="item" onclick={p.ondebrief}>The last landing</button>
  {/if}
  <div class="back lists" role="group" aria-label="Lists">
    {#each LISTS.filter((l) => !(p.fixed && l.id === 'failures')) as l (l.id)}
      <button
        type="button"
        class="item"
        aria-pressed={p.lists[l.id]}
        onclick={() => p.onlist(l.id, !p.lists[l.id])}>{l.name}</button
      >
    {/each}
  </div>
  {#if p.onshare}
    <button type="button" class="item" onclick={p.onshare}>Share this flight</button>
  {/if}
  <button type="button" class="item" onclick={p.onsettings}>Settings</button>
  <a class="item" href={`${p.base}handbook/`} target="_blank">Handbook</a>
  {#if p.onkeep}
    <button type="button" class="item" onclick={p.onkeep}>Save and leave</button>
  {/if}
  <button type="button" class="item" onclick={p.onend}
    >{p.onshare ? 'End the flight' : `Back to the ${p.home}`}</button
  >
</div>
{#if !p.fixed && !Object.values(p.lists).some(Boolean)}
  <div class="day panel">
    <Sun hour={p.hour} onpick={p.onhour} />
    <Pick name="Weather" value={sky as string} options={skies} onpick={change} />
    <Pick
      name="Co-pilot"
      value={levelOf(p.help) as HelpLevel}
      options={levels}
      onpick={(id) => p.onhelp({ ...HELP[id] })}
    />
    <p class="note" role="status">{p.news}</p>
  </div>
{/if}

<style>
  .veil {
    position: absolute;
    inset: 0;
    background: #0b111466;
  }
  .menu {
    position: absolute;
    top: 50%;
    left: 40px;
    width: 340px;
    padding: 19px 13px 13px;
    translate: 0 -50%;
  }
  h2 {
    margin: 0 11px 10px;
    font-size: 27px;
  }
  .menu .item {
    color: inherit;
    text-decoration: none;
    align-items: center;
    padding: 10px 11px 11px;
    font-size: 18px;
    font-weight: 600;
  }
  .back {
    display: flex;
    gap: 3px;
    align-items: center;
    padding-left: 11px;
    font-size: 18px;
    font-weight: 600;
  }
  .back span {
    flex: 1;
  }
  .back .item {
    width: auto;
    background: var(--field);
  }
  .lists {
    padding-left: 0;
  }
  .lists .item {
    flex: 1;
    padding-right: 6px;
    padding-left: 6px;
    background: var(--field);
    font-size: 16px;
    text-align: center;
  }
  .lists .item[aria-pressed='true'] {
    background: var(--cream);
    color: var(--on-cream);
  }
  kbd {
    font: inherit;
    font-size: 14px;
    opacity: 0.75;
  }
  .day {
    position: absolute;
    right: 40px;
    bottom: 40px;
    max-width: calc(100% - 28px);
    padding: 14px 20px 12px;
  }
  .note:empty {
    display: none;
  }
  @media (max-width: 720px) {
    .menu {
      top: 14px;
      right: 14px;
      left: 14px;
      width: auto;
      translate: none;
    }
    .day {
      right: 14px;
      bottom: 14px;
    }
  }
</style>
