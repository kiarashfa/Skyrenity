<script lang="ts">
  import { SKY_LIST } from '../data/skies.ts';
  import { load, save } from '../platform/store.ts';
  import {
    type OwnWeather,
    RANGES,
    readChoice,
    toOwn,
    type WeatherChoice,
  } from '../world/own-weather.ts';
  import { SKIES } from '../world/weather.ts';
  import Slide from './parts/Slide.svelte';

  interface Props {
    choice: WeatherChoice;
    /** Something was picked or changed. */
    onpick?: (choice: WeatherChoice) => void;
  }
  let { choice = $bindable(), onpick }: Props = $props();

  type Row = { key: keyof OwnWeather; name: string; show: (v: number) => string };
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const knots = (v: number) => `${v} kt`;
  const from = (v: number) => `${String(v || 360).padStart(3, '0')}°`;
  const groups: { name: string; rows: Row[] }[] = [
    {
      name: 'Wind',
      rows: [
        { key: 'windFrom', name: 'Near the ground', show: from },
        { key: 'windKt', name: 'Its speed', show: knots },
        { key: 'gustKt', name: 'Gusts', show: (v) => (v ? `+${v} kt` : 'none') },
        { key: 'aloftFrom', name: 'At 3,000 ft', show: from },
        { key: 'aloftKt', name: 'Speed there', show: knots },
        { key: 'highFrom', name: 'At 10,000 ft', show: from },
        { key: 'highKt', name: 'Speed up there', show: knots },
        { key: 'thermals', name: 'Rising warm air', show: percent },
      ],
    },
    {
      name: 'Clouds and air',
      rows: [
        { key: 'low', name: 'Low clouds', show: percent },
        { key: 'baseFt', name: 'Begin at', show: (v) => `${v.toLocaleString('en-US')} ft` },
        { key: 'towers', name: 'How tall', show: percent },
        { key: 'middle', name: 'Middle clouds', show: percent },
        { key: 'high', name: 'High clouds', show: percent },
        { key: 'fog', name: 'Ocean fog', show: percent },
        { key: 'seeMi', name: 'Sight', show: (v) => `${v} mi` },
      ],
    },
    {
      name: 'Rain and the rest',
      rows: [
        { key: 'rain', name: 'Rain', show: percent },
        { key: 'showers', name: 'Showers', show: percent },
        { key: 'snow', name: 'Snow', show: percent },
        { key: 'storm', name: 'Thunderstorm', show: percent },
        { key: 'celsius', name: 'Temperature', show: (v) => `${Math.round(v * 1.8 + 32)} °F` },
        { key: 'inHg', name: 'Pressure', show: (v) => `${v.toFixed(2)} inHg` },
      ],
    },
  ];
  const text = $derived(
    choice.source === 'live'
      ? null
      : choice.source === 'own'
        ? 'Set wind, clouds and rain yourself.'
        : `${SKY_LIST.find((s) => s.id === choice.id)?.text}.`,
  );

  function pick(change: Partial<WeatherChoice>) {
    choice = { ...choice, ...change };
    save('weather', $state.snapshot(choice));
    onpick?.($state.snapshot(choice));
  }
  /** One's own sky begins as a copy of the one picked last. */
  function own() {
    const kept = readChoice(load('weather'));
    const mine = kept.source === 'own' ? kept.own : toOwn(SKIES[choice.id]);
    pick({ source: 'own', own: mine });
  }
</script>

<div class="skies" role="group" aria-label="Weather">
  {#each SKY_LIST as s (s.id)}
    <button
      type="button"
      class="item"
      aria-pressed={choice.source === 'preset' && choice.id === s.id}
      onclick={() => pick({ source: 'preset', id: s.id })}>{s.name}</button
    >
  {/each}
  <button
    type="button"
    class="item"
    aria-pressed={choice.source === 'live'}
    onclick={() => pick({ source: 'live' })}>Live weather</button
  >
  <button type="button" class="item" aria-pressed={choice.source === 'own'} onclick={own}>
    Your own
  </button>
</div>
<p class="note">
  {#if text}
    {text}
  {:else}
    As it is there now. Asks <a href="https://open-meteo.com" target="_blank" rel="noopener"
      >Open-Meteo</a
    > for the place of the flight.
  {/if}
</p>
{#if choice.source === 'own'}
  {#each groups as g (g.name)}
    <h3>{g.name}</h3>
    {#each g.rows as r (r.key)}
      {@const [min, max, step] = RANGES[r.key]}
      <Slide
        name={r.name}
        label={`${g.name}, ${r.name}`}
        {...{ min, max, step }}
        value={choice.own[r.key]}
        show={r.show}
        onslide={(v) => (choice = { ...choice, own: { ...choice.own, [r.key]: v } })}
        ondone={() => pick({})}
      />
    {/each}
  {/each}
{/if}

<style>
  .skies {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
  }
  .skies button {
    display: block;
    font-weight: 500;
  }
  h3 {
    margin: 14px 11px 4px;
    font-size: 15px;
    color: var(--soft);
  }
</style>
