<script lang="ts" module>
  export type SetupPart = 'from' | 'to' | 'craft' | 'sky' | 'help';
</script>

<script lang="ts">
  import {
    findSpots,
    type FlightPlan,
    minutesOf,
    nice,
    runwayOf,
    runwaysOf,
    type Spot,
    SPOTS,
    spotOf,
    wayBetween,
    type Wind,
    windOn,
  } from '../app/flight-plan.ts';
  import { CARDINAL_PAINT } from '../data/aircraft/cessna-177b-paint.ts';
  import type { Help } from '../sim/flight/help.ts';
  import type { WeatherChoice } from '../world/own-weather.ts';
  import HelpRows from './HelpRows.svelte';
  import Icon from './parts/Icon.svelte';
  import Pick from './parts/Pick.svelte';
  import Rail from './parts/Rail.svelte';
  import Sun from './Sun.svelte';
  import Weather from './Weather.svelte';

  interface Props {
    plan: FlightPlan;
    part: SetupPart;
    wind: Wind;
    hour: number;
    weather: WeatherChoice;
    help: Help;
    /** Engine off at the start. */
    cold: boolean;
    paint: string;
    onpart: (part: SetupPart) => void;
    onplan: (change: Partial<FlightPlan>) => void;
    onhour: (hour: number) => void;
    onweather: (choice: WeatherChoice) => void;
    onhelp: (help: Help) => void;
    oncold: (cold: boolean) => void;
    onpaint: (id: string) => void;
    /** The list points at a place. */
    onover: (id: string | null) => void;
    onfly: () => void;
  }
  let p: Props = $props();

  const PARTS = [
    { id: 'from', name: 'From', icon: 'from', title: 'Where from?' },
    { id: 'to', name: 'To', icon: 'to', title: 'Where to?' },
    { id: 'craft', name: 'Aircraft', icon: 'craft', title: 'Which paint?' },
    { id: 'sky', name: 'Weather', icon: 'sky', title: 'What weather?' },
    { id: 'help', name: 'Co-pilot', icon: 'help', title: 'How much help?' },
  ] as const;
  const USUAL = ['gate', 'bay', 'KSFO', 'KSQL', 'KHAF', 'KOAK'];

  let typed = $state('');
  const from = $derived(spotOf(p.plan.from)!);
  const to = $derived(spotOf(p.plan.to));
  const runway = $derived(runwayOf(p.plan, p.wind));
  const airports = SPOTS.filter((s) => s.airport);
  const near = $derived(
    airports
      .filter((s) => s !== from)
      .toSorted((a, b) => wayBetween(from, a).nm - wayBetween(from, b).nm),
  );
  const found = $derived(
    typed.trim()
      ? findSpots(typed, p.part === 'to' ? near : SPOTS)
      : p.part === 'to'
        ? near
        : [...USUAL.map((id) => spotOf(id)!), ...SPOTS.filter((s) => !USUAL.includes(s.id))],
  );

  const point = (id: string | null) => ({
    onpointerenter: () => p.onover(id),
    onpointerleave: () => p.onover(null),
    onfocus: () => p.onover(id),
    onblur: () => p.onover(null),
  });
  function choose(s: Spot | null) {
    if (p.part === 'to') p.onplan({ to: s?.id ?? null });
    else if (s) p.onplan({ from: s.id, runway: null, to: p.plan.to === s.id ? null : p.plan.to });
    typed = '';
    p.onover(null);
  }
  const breeze = (course: number) => {
    const { ahead } = windOn(p.wind, course);
    return `${Math.abs(Math.round(ahead))} kt ${ahead < -0.5 ? 'tail' : 'head'}wind`;
  };
  const summary = $derived(
    to
      ? `${wayBetween(from, to).nm.toFixed(0)} nautical miles, about ${minutesOf(from, to, p.wind)} minutes`
      : runway
        ? `Runway ${runway.name}, ${nice(runway.lengthFt)} ft`
        : from.text,
  );
</script>

<h1 class="sr-only">Free flight</h1>
<Rail
  label="Parts of the flight"
  parts={PARTS}
  open={p.part}
  onopen={(id) => {
    typed = '';
    p.onpart(id);
  }}
/>
<section class="drawer panel" aria-label={PARTS.find((x) => x.id === p.part)!.name}>
  <h2>{PARTS.find((x) => x.id === p.part)!.title}</h2>
  {#if p.part === 'from' || p.part === 'to'}
    <label class="find">
      <Icon name="find" size={19} />
      <input
        type="text"
        placeholder="Name or code"
        autocomplete="off"
        spellcheck="false"
        aria-label="Find a place"
        bind:value={typed}
        onkeydown={(e) => {
          if (e.key === 'Enter' && typed.trim() && found[0]) choose(found[0]);
        }}
      />
    </label>
    <div class="spots scrolls">
      {#if p.part === 'to' && !typed.trim()}
        <button type="button" class="item" aria-pressed={!to} onclick={() => choose(null)}>
          <b>Just fly around</b>
          <small class="line">Land where you like</small>
        </button>
      {/if}
      {#each found as s (s.id)}
        <button
          type="button"
          class="item"
          aria-pressed={s === (p.part === 'to' ? to : from)}
          onclick={() => choose(s)}
          {...point(s.id)}
        >
          <b>{s.name}</b>
          <span class="side">{s.airport ? s.id : ''}</span>
          <small class="line">
            {p.part === 'to'
              ? `${wayBetween(from, s).nm.toFixed(0)} nm, ${minutesOf(from, s, p.wind)} min`
              : s.text}
          </small>
        </button>
      {:else}
        <p class="note">Nothing here has this name.</p>
      {/each}
    </div>
    {#if p.part === 'from' && from.airport && !typed.trim()}
      <div class="runways" role="group" aria-label="Runway">
        {#each runwaysOf(from.airport, p.wind).slice(0, 4) as r (r.name)}
          <button
            type="button"
            class="item"
            aria-pressed={r.name === runway?.name}
            onclick={() => p.onplan({ runway: r.name })}
          >
            <b>{r.name}</b><small>{breeze(r.course)}</small>
          </button>
        {/each}
      </div>
      <Pick
        name="Engine"
        value={p.cold}
        options={[
          { id: false, name: 'Running' },
          { id: true, name: 'Off' },
        ]}
        tip="Off: start it yourself by the checklist"
        onpick={p.oncold}
      />
    {/if}
  {:else if p.part === 'craft'}
    {#each CARDINAL_PAINT as c (c.id)}
      <button
        type="button"
        class="item paint"
        aria-pressed={p.paint === c.id}
        onclick={() => p.onpaint(c.id)}
      >
        <span class="inks" aria-hidden="true">
          {#each [c.colors.base, c.colors.second, c.colors.third] as ink (ink)}
            <i style:background={ink}></i>
          {/each}
        </span>
        <b>{c.name}</b>
        <small>Cessna Cardinal 177B</small>
      </button>
    {/each}
  {:else if p.part === 'sky'}
    <div class="long scrolls"><Weather choice={p.weather} onpick={p.onweather} /></div>
    {#if p.weather.source !== 'live'}
      <p class="note">
        Wind from {String(Math.round(p.wind.from / 10) * 10 || 360).padStart(3, '0')}° at {Math.round(
          p.wind.kt,
        )} knots.
      </p>
    {/if}
  {:else}
    <div class="long scrolls"><HelpRows help={p.help} onchange={p.onhelp} /></div>
  {/if}
</section>
<div class="sum">
  <button type="button" class="go" data-first onclick={p.onfly}>Fly</button>
  <p class="panel"><b>{from.name}{to ? ` to ${to.name}` : ''}</b>{summary}</p>
</div>
<div class="sundial panel"><Sun hour={p.hour} onpick={p.onhour} /></div>

<style>
  .find {
    display: flex;
    gap: 10px;
    align-items: center;
    height: 41px;
    padding: 0 12px;
    margin-bottom: 9px;
    border-radius: var(--r-item);
    background: var(--field);
    cursor: text;
  }
  .find:focus-within {
    box-shadow: 0 0 0 2px var(--amber);
  }
  .find input {
    width: 100%;
    border: 0;
    outline: none;
    background: none;
    color: inherit;
    font: inherit;
  }
  .find input::placeholder {
    color: #fff8eccc;
    opacity: 1;
  }
  .spots {
    display: grid;
    gap: 1px;
    max-height: 288px;
    padding: 2px;
    margin: -2px;
  }
  .line {
    grid-column: 1 / -1;
  }
  .runways {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 5px;
    margin: 11px 0 5px;
  }
  .runways .item {
    display: block;
    padding: 6px 8px 7px;
    background: var(--field);
  }
  .runways .item[aria-pressed='true'] {
    background: var(--cream);
  }
  .runways b {
    font-size: 18px;
  }
  .runways small {
    display: block;
    font-size: 12.5px;
    line-height: 1.25;
  }
  .paint {
    grid-template-columns: 62px 1fr;
    margin-bottom: 2px;
  }
  .inks {
    display: flex;
    grid-row: 1 / 3;
    align-self: center;
    width: 48px;
    height: 26px;
    overflow: hidden;
    border-radius: 4px;
  }
  .inks i {
    flex: 1;
  }
  .long {
    max-height: 470px;
    padding: 2px;
    margin: -2px;
  }
  .sum {
    position: absolute;
    bottom: 40px;
    left: 40px;
    z-index: 3;
    display: flex;
    gap: 9px;
    align-items: stretch;
  }
  .go {
    width: 150px;
    height: 66px;
    font-size: 26px;
  }
  .sum p {
    padding: 9px 18px 10px;
    border-radius: var(--r-button);
    font-size: 16px;
    line-height: 1.35;
  }
  .sum b {
    display: block;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
  }
  .sundial {
    position: absolute;
    right: 40px;
    bottom: 40px;
    padding: 13px 18px 9px;
  }
  @media (max-width: 1080px) {
    .sundial {
      bottom: 116px;
    }
  }
  @media (max-width: 720px) {
    .sum {
      right: 14px;
      bottom: 14px;
      left: 14px;
    }
    .sundial {
      right: 14px;
      bottom: 104px;
      left: 14px;
    }
    .spots {
      max-height: 190px;
    }
    .long {
      max-height: 240px;
    }
  }
</style>
