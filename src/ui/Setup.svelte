<script lang="ts" module>
  export type SetupPart = 'from' | 'to' | 'route' | 'craft' | 'sky' | 'help';
</script>

<script lang="ts">
  import {
    finalsOf,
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
  import type { ComponentProps } from 'svelte';
  import type { Totals } from '../app/route.ts';
  import HelpRows from './HelpRows.svelte';
  import Icon from './parts/Icon.svelte';
  import Pick from './parts/Pick.svelte';
  import Rail from './parts/Rail.svelte';
  import Route from './Route.svelte';
  import Sun from './Sun.svelte';
  import Weather from './Weather.svelte';

  interface Props {
    /** What the drawer of the route needs. */
    route: ComponentProps<typeof Route>;
    totals: Totals;
    plan: FlightPlan;
    part: SetupPart;
    wind: Wind;
    hour: number;
    weather: WeatherChoice;
    help: Help;
    /** Engine off at the start. */
    cold: boolean;
    paint: string;
    /** This flight came with a link or a file. */
    shared: { text: string } | null;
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
    onshare: () => void;
    /** A flight that was laid aside, in words. */
    kept: string | null;
    onkept: () => void;
    onfile: (file: File | undefined) => void;
    /** Leaves the shared flight for the own plan. */
    ondrop: () => void;
    /** To the home page. */
    onhome: () => void;
  }
  let p: Props = $props();

  const PARTS = [
    { id: 'from', name: 'From', icon: 'from', title: 'Where from?' },
    { id: 'to', name: 'To', icon: 'to', title: 'Where to?' },
    { id: 'route', name: 'Route', icon: 'route', title: 'Which way?' },
    { id: 'craft', name: 'Aircraft', icon: 'craft', title: 'Which paint?' },
    { id: 'sky', name: 'Weather', icon: 'sky', title: 'What weather?' },
    { id: 'help', name: 'Co-pilot', icon: 'help', title: 'How much help?' },
  ] as const;
  const USUAL = ['gate', 'bay', 'KSFO', 'KSQL', 'KHAF', 'KOAK'];

  let typed = $state('');
  const from = $derived(spotOf(p.plan.from)!);
  const to = $derived(spotOf(p.plan.to));
  const runway = $derived(runwayOf(p.plan, p.wind));
  /** Ways before the runway from which one can practice the approach. */
  const finals = $derived(from.airport && runway ? finalsOf(from.id, runway.name) : []);
  function useRunway(name: string) {
    const { final } = p.plan;
    const fits = final && finalsOf(from.id, name).includes(final);
    p.onplan({ runway: name, final: fits ? final : null });
  }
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
  const over = $derived(p.plan.via?.length ?? 0);
  const summary = $derived(
    over
      ? `${over} ${over > 1 ? 'places' : 'place'} on the way, ${p.totals.nm.toFixed(0)} nautical miles, about ${p.totals.minutes} minutes`
      : to
        ? `${wayBetween(from, to).nm.toFixed(0)} nautical miles, about ${minutesOf(from, to, p.wind)} minutes`
        : runway && p.plan.final
          ? `Runway ${runway.name}, ${+(p.plan.final / 1852).toFixed(1)} miles before it`
          : runway
            ? `Runway ${runway.name}, ${nice(runway.lengthFt)} ft`
            : from.text,
  );
  const title = $derived(
    p.plan.final ? `Approach to ${from.name}` : `${from.name}${to ? ` to ${to.name}` : ''}`,
  );
</script>

<h1 class="sr-only">Free flight</h1>
<Rail
  label="Parts of the flight"
  parts={PARTS}
  open={p.part}
  onhome={p.onhome}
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
            onclick={() => useRunway(r.name)}
          >
            <b>{r.name}</b><small>{breeze(r.course)}</small>
          </button>
        {/each}
      </div>
      {#if finals.length}
        <Pick
          name="Begin"
          value={p.plan.final ?? 0}
          options={[
            { id: 0, name: 'On the runway' },
            ...finals.map((m) => ({ id: m, name: `${m / 1852} miles before it` })),
            // An approach that came with a link begins where it wants.
            ...(p.plan.final && !finals.includes(p.plan.final)
              ? [{ id: p.plan.final, name: `${(p.plan.final / 1852).toFixed(1)} miles before it` }]
              : []),
          ]}
          tip="Practice the approach as often as you like: R begins it again"
          onpick={(m) => p.onplan({ final: m || null, runway: runway!.name })}
        />
      {/if}
      {#if !p.plan.final}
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
    {/if}
  {:else if p.part === 'route'}
    <Route {...p.route} />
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
<div class={['sum', p.part === 'route' && 'only']}>
  <button type="button" class="go" data-first onclick={p.onfly}>Fly</button>
  <div class="panel what">
    <p><b>{title}</b>{summary}</p>
    <div class="give">
      <button type="button" class="plain" onclick={p.onshare}>Share</button>
      <label class="plain">
        Open a file
        <input
          type="file"
          accept=".json,application/json"
          onchange={(e) => {
            p.onfile(e.currentTarget.files?.[0]);
            e.currentTarget.value = '';
          }}
        />
      </label>
    </div>
  </div>
</div>
{#if p.shared}
  <div class={['shared panel', p.part === 'route' && 'busy']} role="status">
    <p><b>Shared with you</b>{p.shared.text}</p>
    <button type="button" class="plain" onclick={p.ondrop}>Your own plan</button>
  </div>
{/if}
{#if p.kept && !p.shared}
  <div class={['shared panel', p.part === 'route' && 'busy']}>
    <p><b>Your flight waits</b>{p.kept}</p>
    <button type="button" class="plain" onclick={p.onkept}>Go on flying</button>
  </div>
{/if}
<div class={['sundial panel', p.part === 'route' && 'away']}>
  <Sun hour={p.hour} onpick={p.onhour} />
</div>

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
  /* The profile of the way needs the room beside the button. */
  .only .what,
  .away {
    display: none;
  }
  .go {
    flex: none;
    width: 150px;
    height: 66px;
    font-size: 26px;
  }
  .what {
    display: flex;
    gap: 22px;
    align-items: center;
    padding: 9px 12px 10px 18px;
    border-radius: var(--r-button);
  }
  .sum p,
  .shared p {
    font-size: 16px;
    line-height: 1.35;
  }
  .give {
    display: flex;
    gap: 6px;
    white-space: nowrap;
  }
  .give label {
    cursor: pointer;
  }
  .give label:hover {
    background: var(--field);
  }
  .give label:focus-within {
    outline: 2px solid var(--amber);
    outline-offset: 2px;
  }
  .give input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }
  .shared {
    position: absolute;
    top: 40px;
    left: 50%;
    z-index: 3;
    display: flex;
    gap: 22px;
    align-items: center;
    padding: 9px 12px 10px 18px;
    border-radius: var(--r-button);
    translate: -50% 0;
  }
  .shared b {
    display: block;
    font-weight: 600;
  }
  .shared .plain {
    white-space: nowrap;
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
    .go {
      width: 92px;
      height: auto;
      min-height: 66px;
    }
    .what {
      flex: 1;
      gap: 10px;
      justify-content: space-between;
      min-width: 0;
      padding-left: 13px;
    }
    .what b {
      font-size: 18px;
    }
    /* Files are for computers; a phone opens the link. */
    .give label {
      display: none;
    }
    .shared {
      top: auto;
      right: 14px;
      bottom: 232px;
      left: 14px;
      justify-content: space-between;
      translate: none;
    }
    .busy {
      display: none;
    }
    .sundial {
      right: 14px;
      bottom: 132px;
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
