<script lang="ts">
  import { findSpots, MOST_VIA, type Spot, type Via } from '../app/flight-plan.ts';
  import { PASSED, type RouteLeg, type Stop, type Totals } from '../app/route.ts';
  import Icon from './parts/Icon.svelte';

  interface Props {
    stops: Stop[];
    legs: RouteLeg[];
    totals: Totals;
    /** Radio beacons of the region. */
    beacons: readonly Via[];
    /** The plan ends at an airport. */
    ends: boolean;
    /** Airspace is drawn on the map. */
    spaces: boolean;
    /** `find` is true for a place that may lie outside of the picture. */
    onadd: (v: Via, find: boolean) => void;
    /** Counted among the points between start and end. */
    onremove: (k: number) => void;
    onearlier: (k: number) => void;
    onspaces: (on: boolean) => void;
    onover: (id: string | null) => void;
    onto: () => void;
  }
  let p: Props = $props();

  let typed = $state('');
  const list = $derived(
    [...PASSED, ...p.beacons].map((v): Spot & { via: Via } => ({
      ...v,
      text: '',
      airport: null,
      via: v,
    })),
  );
  const found = $derived(
    typed.trim()
      ? (findSpots(typed, list) as typeof list).filter((v) => !p.stops.some((s) => s.id === v.id))
      : [],
  );
  const full = $derived(p.stops.length - (p.ends ? 2 : 1) >= MOST_VIA);
  const three = (deg: number) => String(Math.round(deg) % 360 || 360).padStart(3, '0');
  function add(v: Via) {
    p.onadd(v, true);
    typed = '';
    p.onover(null);
  }
</script>

<label class="find">
  <Icon name="find" size={19} />
  <input
    type="text"
    placeholder="Fly over…"
    autocomplete="off"
    spellcheck="false"
    aria-label="Find a place to fly over"
    disabled={full}
    bind:value={typed}
    onkeydown={(e) => {
      if (e.key === 'Enter' && found[0]) add(found[0].via);
    }}
  />
</label>
<div class="stops scrolls">
  {#if typed.trim()}
    {#each found.slice(0, 8) as v (v.id)}
      <button
        type="button"
        class="item"
        onclick={() => add(v.via)}
        onpointerenter={() => p.onover(v.id)}
        onpointerleave={() => p.onover(null)}
        onfocus={() => p.onover(v.id)}
        onblur={() => p.onover(null)}
      >
        <b>{v.name}</b><span class="side">{v.id}</span>
      </button>
    {:else}
      <p class="note">Nothing here has this name.</p>
    {/each}
  {:else}
    <ol>
      {#each p.stops as s, k (`${s.id} ${k}`)}
        {@const leg = p.legs[k - 1]}
        {@const between = k > 0 && !(p.ends && k === p.stops.length - 1)}
        <li>
          <i class={[between && 'dot']} aria-hidden="true">{between ? k : ''}</i>
          <div>
            <b>{s.name}</b>
            <small>
              {leg
                ? `${three(leg.course)}°, ${leg.nm.toFixed(leg.nm < 10 ? 1 : 0)} nm, ${Math.max(1, Math.round(leg.minutes))} min`
                : 'Start'}
            </small>
          </div>
          {#if between}
            {#if k > 1}
              <button
                type="button"
                class="small"
                aria-label={`Fly over ${s.name} earlier`}
                title="Earlier"
                onclick={() => p.onearlier(k - 1)}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 8l4-4 4 4" /></svg>
              </button>
            {/if}
            <button
              type="button"
              class="small"
              aria-label={`Leave out ${s.name}`}
              title="Leave out"
              onclick={() => p.onremove(k - 1)}
            >
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.500l7 7m0-7l-7 7" /></svg>
            </button>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</div>
{#if !typed.trim()}
  <p class="note">
    {#if full}
      That is as many places as a flight can take.
    {:else}
      Click the map to add a place, and drag a place to move it.
    {/if}
  </p>
  {#if !p.ends}
    <button type="button" class="plain end" onclick={p.onto}>Choose where to land</button>
  {/if}
  <button
    type="button"
    class="item spaces"
    aria-pressed={p.spaces}
    onclick={() => p.onspaces(!p.spaces)}
  >
    <b>Airspace</b><span class="side">{p.spaces ? 'Shown' : 'Hidden'}</span>
  </button>
{/if}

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
  .stops {
    max-height: 300px;
    padding: 2px;
    margin: -2px;
  }
  ol {
    padding: 0;
    margin: 0;
    list-style: none;
  }
  li {
    position: relative;
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 5px 4px 6px 42px;
  }
  li > div {
    flex: 1;
    min-width: 0;
  }
  /* A line joins the places in the order of the flight. */
  li:not(:last-child)::after {
    position: absolute;
    top: 50%;
    left: 21px;
    width: 2px;
    height: 100%;
    background: var(--amber);
    content: '';
  }
  li i {
    position: absolute;
    top: 50%;
    left: 15px;
    z-index: 1;
    width: 14px;
    height: 14px;
    border: 3px solid var(--amber);
    border-radius: 50%;
    background: #10191d;
    translate: 0 -50%;
  }
  li i.dot {
    left: 11px;
    width: 22px;
    height: 22px;
    border: 0;
    background: var(--amber);
    color: var(--on-amber);
    font-size: 13px;
    font-style: normal;
    font-weight: 700;
    line-height: 22px;
    text-align: center;
  }
  b {
    font-weight: 600;
  }
  li b {
    display: block;
    overflow: hidden;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  small {
    font-size: 14.5px;
    color: var(--soft);
    font-variant-numeric: tabular-nums;
  }
  .small {
    display: grid;
    flex: none;
    width: 30px;
    height: 30px;
    border-radius: var(--r-item);
    place-items: center;
  }
  .small:hover {
    background: var(--field);
  }
  .small svg {
    width: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .end {
    margin: 9px 11px 0;
  }
  .spaces {
    margin-top: 9px;
  }
  .spaces[aria-pressed='false'] {
    background: var(--field);
  }
  @media (max-width: 720px) {
    /* The profile needs the lower half of the screen. */
    .stops {
      max-height: 150px;
    }
    .note {
      display: none;
    }
  }
</style>
