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

  interface Props {
    choice: WeatherChoice;
    /** Something was picked or changed. */
    onpick?: (choice: WeatherChoice) => void;
    /** Names of the fields, so that two lists on a page stay apart. */
    name?: string;
  }
  let { choice = $bindable(), onpick, name = 'sky' }: Props = $props();

  type Row = { key: keyof OwnWeather; name: string; show: (v: number) => string };
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const knots = (v: number) => `${v} kt`;
  const from = (v: number) => `from ${String(v || 360).padStart(3, '0')}°`;
  const groups: { name: string; rows: Row[] }[] = [
    {
      name: 'Wind',
      rows: [
        { key: 'windFrom', name: 'Wind near the ground', show: from },
        { key: 'windKt', name: 'Its speed', show: knots },
        { key: 'gustKt', name: 'Gusts', show: (v) => (v ? `${v} kt more` : 'none') },
        { key: 'aloftFrom', name: 'Wind at 3,000 ft', show: from },
        { key: 'aloftKt', name: 'Speed at 3,000 ft', show: knots },
        { key: 'highFrom', name: 'Wind at 10,000 ft', show: from },
        { key: 'highKt', name: 'Speed at 10,000 ft', show: knots },
        { key: 'thermals', name: 'Rising warm air', show: percent },
      ],
    },
    {
      name: 'Clouds and air',
      rows: [
        { key: 'low', name: 'Low clouds', show: percent },
        { key: 'baseFt', name: 'They begin at', show: (v) => `${v.toLocaleString('en-US')} ft` },
        { key: 'towers', name: 'How tall they grow', show: percent },
        { key: 'middle', name: 'Middle clouds', show: percent },
        { key: 'high', name: 'High clouds', show: percent },
        { key: 'fog', name: 'Ocean fog', show: percent },
        { key: 'seeMi', name: 'Sight', show: (v) => `${v} mi` },
      ],
    },
    {
      name: 'Rain and the rest',
      rows: [
        { key: 'rain', name: 'Rain everywhere', show: percent },
        { key: 'showers', name: 'Showers', show: percent },
        { key: 'snow', name: 'Snow', show: percent },
        { key: 'storm', name: 'Thunderstorm', show: percent },
        {
          key: 'celsius',
          name: 'Temperature at sea level',
          show: (v) => `${Math.round(v * 1.8 + 32)} °F (${v} °C)`,
        },
        { key: 'inHg', name: 'Pressure', show: (v) => `${v.toFixed(2)} inHg` },
      ],
    },
  ];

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

<fieldset>
  <legend>Weather</legend>
  <div class="skies">
    {#each SKY_LIST as s (s.id)}
      <label>
        <input
          type="radio"
          {name}
          value={s.id}
          checked={choice.source === 'preset' && choice.id === s.id}
          onchange={() => pick({ source: 'preset', id: s.id })}
        />
        <span><b>{s.name}</b><small>{s.text}</small></span>
      </label>
    {/each}
    <label>
      <input
        type="radio"
        {name}
        value="live"
        checked={choice.source === 'live'}
        onchange={() => pick({ source: 'live' })}
      />
      <span>
        <b>Live weather</b>
        <small>
          As it is there now. Asks <a href="https://open-meteo.com" target="_blank" rel="noopener">
            Open-Meteo
          </a> for the place of the flight
        </small>
      </span>
    </label>
    <label>
      <input type="radio" {name} value="own" checked={choice.source === 'own'} onchange={own} />
      <span><b>Your own</b><small>Set wind, clouds and rain yourself</small></span>
    </label>
  </div>
  {#if choice.source === 'own'}
    <div class="editor">
      {#each groups as g (g.name)}
        <h3>{g.name}</h3>
        {#each g.rows as r (r.key)}
          {@const [min, max, step] = RANGES[r.key]}
          <label class="slider">
            <span>{r.name}</span>
            <input
              type="range"
              {min}
              {max}
              {step}
              value={choice.own[r.key]}
              aria-label={`${g.name}, ${r.name}`}
              aria-valuetext={r.show(choice.own[r.key])}
              oninput={(e) =>
                (choice = {
                  ...choice,
                  own: { ...choice.own, [r.key]: Number(e.currentTarget.value) },
                })}
              onchange={() => pick({})}
            />
            <output>{r.show(choice.own[r.key])}</output>
          </label>
        {/each}
      {/each}
    </div>
  {/if}
</fieldset>

<style>
  fieldset {
    margin: 1.25rem 0;
  }
  legend {
    margin-bottom: 0.4rem;
    color: var(--quiet);
  }
  input {
    accent-color: var(--accent);
  }
  .skies {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
    column-gap: 1.5rem;
  }
  .skies label {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    padding: 0.45rem 0;
    border-top: 1px solid var(--line);
  }
  small {
    display: block;
    color: var(--quiet);
  }
  h3 {
    margin: 1rem 0 0.25rem;
    font-weight: 600;
  }
  .slider {
    display: grid;
    grid-template-columns: 11rem 1fr 7.5rem;
    gap: 0.75rem;
    align-items: center;
    padding: 0.2rem 0;
  }
  .slider input {
    width: 100%;
    min-width: 0;
  }
  output {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 34rem) {
    .slider {
      grid-template-columns: 1fr 6.5rem;
    }
    .slider input {
      grid-column: 1 / -1;
      grid-row: 2;
    }
  }
</style>
