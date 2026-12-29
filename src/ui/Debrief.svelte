<script lang="ts">
  import { spotOf } from '../app/flight-plan.ts';
  import { CARDINAL_LANDING } from '../data/aircraft/cessna-177b-landing.ts';
  import type { Landed, Moment } from '../game/flight-watch.ts';
  import { faultOf } from '../game/fault.ts';
  import { scoreLanding, wordsFor } from '../game/landing.ts';
  import { marksOf } from '../game/marks.ts';
  import { pathAbove } from '../game/runways.ts';
  import Keys from './parts/Keys.svelte';
  import type { Prefs } from './prefs.ts';

  interface Props {
    landed: Landed;
    /** Points of the best landing before this one with the same help, or null. */
    best: number | null;
    units: Prefs['units'];
    /** The flight can go on. */
    open: boolean;
    /** The aircraft on the map follows the hand. */
    onmoment: (m: Moment) => void;
    onagain: () => void;
    /** The same approach against this one as a ghost. */
    onghost: () => void;
    onshare: () => void;
    onwatch: () => void;
    onflyon: () => void;
    ondone: () => void;
  }
  let {
    landed,
    best,
    units,
    open,
    onmoment,
    onagain,
    onghost,
    onshare,
    onwatch,
    onflyon,
    ondone,
  }: Props = $props();

  const FT = 0.3048;
  const { landing, way } = $derived(landed);
  const score = $derived(scoreLanding(landing, CARDINAL_LANDING));
  const words = $derived(score && wordsFor(landing, score, CARDINAL_LANDING));
  /** The one cause, when the way down shows it; otherwise what cost the most points. */
  const fault = $derived(faultOf(landed, CARDINAL_LANDING));
  const marks = $derived(marksOf(landed, CARDINAL_LANDING));
  const last = $derived(Math.max(1, way.length - 1));
  const touch = $derived(
    Math.max(
      0,
      way.findIndex((w) => w.down),
    ),
  );

  // It begins some seconds before the touch, where most of the story is.
  let at = $state(0);
  $effect.pre(() => {
    at = Math.max(0, touch - 40);
  });
  const now = $derived(way[Math.min(at, last)]);
  $effect(() => {
    if (now) onmoment(now);
  });
  /** Says the moment once more, for a map that was not there yet. */
  export function tell(): void {
    if (now) onmoment(now);
  }

  const metric = $derived(units === 'metric');
  const nice = (v: number) => (Math.round(v) || 0).toLocaleString('en-US');
  const height = (m: number) => (metric ? nice(m) : nice(m / FT));
  const readings = $derived(
    now
      ? [
          [height(now.above), metric ? 'm' : 'ft'],
          [nice(now.kt * (metric ? 1.852 : 1)), metric ? 'km/h' : 'kt'],
          metric ? [now.climb.toFixed(1), 'm/s'] : [nice((now.climb / FT) * 60), 'ft/min'],
          [height(Math.abs(now.side)), `${metric ? 'm' : 'ft'} beside the line`],
          [nice(now.power * 100), '% power'],
        ]
      : [],
  );

  const compared = $derived.by(() => {
    if (!score || best === null) return 'points';
    const more = score.total - best;
    if (more > 0) return 'points, your best so far';
    return more ? `points, ${-more} below your best` : 'points, as good as your best';
  });

  // ---- The chart --------------------------------------------------------------------------------
  const [W, H, FLOOR] = [1000, 118, 102];
  const x = (k: number) => (k / last) * W;
  const top = $derived(Math.max(60, ...way.map((w) => w.above)) * 1.08);
  const y = (above: number) => FLOOR - (Math.max(0, above) / top) * 82;
  const line = (f: (w: Moment) => number) =>
    way.map((w, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)} ${f(w).toFixed(1)}`).join('');
  const flown = $derived(line((w) => y(w.above)));
  const ideal = $derived(line((w) => y(pathAbove(w.past, landing.length))));
  const speed = $derived(line((w) => Math.max(8, Math.min(FLOOR, 72 - (w.kt - 60) * 1.4))));

  const pins: HTMLElement[] = $state([]);
  /** Puts the marks where the map shows their moments. */
  export function place(screen: (m: Moment) => { x: number; y: number }): void {
    marks.forEach((m, k) => {
      const p = screen(way[m.at]!);
      const e = pins[k];
      if (e) e.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
    });
  }
  /** Heights of the little masts, so that words stand on two levels. */
  const masts = [74, 46, 98, 50];
</script>

<div class="shade"></div>
<div class="marks" aria-hidden="true">
  {#each marks as m, k (m.at)}
    <div
      class={['mark', m.warn && 'warn', k === marks.length - 2 && 'left']}
      style:--mast={`${masts[k]}px`}
      bind:this={pins[k]}
    >
      <u></u><i></i>
      <p class="panel"><b>{m.title}</b>{m.text}</p>
    </div>
  {/each}
</div>

<div class="ui">
  <section class="score" aria-label="Result">
    <h1>
      {landing.runway
        ? `${spotOf(landing.airport)?.name}, runway ${landing.runway}`
        : 'Beside a runway'}
    </h1>
    {#if score && words}
      <p class="total"><b>{score.total}</b><span>{compared}</span></p>
      <p>{words.well}</p>
      {#if fault}
        <p>{fault.say} Next time: <Keys text={fault.fix} /></p>
      {:else if words.next}<p>{words.next}</p>{/if}
      <p class="quiet">Approach: {score.approach.word}. Flown with {landing.help}.</p>
    {:else}
      <p>
        You touched down at {nice((landing.sink / FT) * 60)} ft/min. Points are given on runways only.
      </p>
    {/if}
  </section>

  {#if score}
    <ul class="parts panel" aria-label="Points">
      {#each score.parts as p (p.id)}
        <li class={[p.points / p.most < 0.7 && 'warn']}>
          <span>{p.name}<small>{p.text}</small></span><b>{p.points} / {p.most}</b>
        </li>
      {/each}
    </ul>
  {/if}

  {#if way.length > 8}
    <p class="readings" aria-hidden="true">
      {#each readings as [value, unit] (unit)}<span><b>{value}</b> {unit}</span>{/each}
    </p>
    <div class="chart panel">
      <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
        <path d={ideal} class="ideal" />
        <path d={`${flown}L${W} ${FLOOR}L0 ${FLOOR}Z`} class="under" />
        <path d={flown} class="flown" />
        <path d={speed} class="speed" />
        <path d={`M${x(touch)} 24V${FLOOR}`} class="ideal" />
        <path d={`M${x(at)} 8V${H - 8}`} class="cursor" />
      </svg>
      <p class="names" aria-hidden="true">
        <span class="amber">Height</span><span class="blue">Speed</span>
      </p>
      <span class="touch" aria-hidden="true" style:left={`${(touch / last) * 100}%`}>Touchdown</span
      >
      <input
        type="range"
        min="0"
        max={last}
        step="1"
        bind:value={at}
        aria-label="Move along the approach"
        aria-valuetext={readings.map((r) => r.join(' ')).join(', ')}
      />
    </div>
  {/if}

  <div class="acts">
    {#if landing.runway}
      <button type="button" class="go" data-first onclick={onagain}>Fly this approach again</button>
      <button type="button" class="act panel" onclick={onghost}>Against your ghost</button>
    {/if}
    <button type="button" class="act panel" onclick={onwatch}>Watch it</button>
    <button type="button" class="act panel" onclick={onshare}>Share it</button>
    {#if open}<button type="button" class="act panel" onclick={onflyon}>Fly on</button>{/if}
    <button type="button" class="act panel" onclick={ondone}>Back to the map</button>
  </div>
</div>

<style>
  .shade {
    position: absolute;
    inset: 0;
    background: linear-gradient(125deg, #0b1114c9, #0b111400 38%);
    pointer-events: none;
  }
  .score {
    position: absolute;
    top: 36px;
    left: 40px;
    width: 372px;
    max-width: calc(100% - 28px);
    font-size: 16px;
    text-shadow: 0 1px 5px #0b1114b0;
  }
  h1 {
    font-size: 21px;
    font-weight: 600;
    line-height: 1.25;
  }
  .score p {
    margin-top: 6px;
    text-wrap: pretty;
  }
  .score .total {
    display: flex;
    gap: 12px;
    align-items: baseline;
    margin-top: 2px;
  }
  .total b {
    font-size: 54px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.1;
  }
  .score .quiet {
    color: var(--soft);
    font-size: 15px;
  }
  .parts {
    position: absolute;
    top: 36px;
    right: 40px;
    width: 286px;
    padding: 8px 16px 9px;
    font-size: 15px;
    line-height: 1.3;
  }
  .parts li {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 10px;
    align-items: baseline;
    padding: 4px 0;
  }
  .parts small {
    display: block;
    color: var(--soft);
    font-size: 13.5px;
  }
  .parts b {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .parts .warn b {
    color: var(--amber);
  }
  .readings {
    position: absolute;
    right: 40px;
    bottom: 222px;
    display: flex;
    gap: 22px;
    font-size: 15px;
    text-shadow: 0 1px 5px #0b1114c0;
  }
  .readings b {
    font-size: 17px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .chart {
    position: absolute;
    right: 40px;
    bottom: 98px;
    left: 40px;
    height: 118px;
    overflow: hidden;
  }
  .chart:focus-within {
    outline: 2px solid var(--amber);
  }
  .chart svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .chart path {
    fill: none;
    vector-effect: non-scaling-stroke;
  }
  .chart .ideal {
    stroke: #fff8ec90;
    stroke-dasharray: 3 6;
  }
  .chart .under {
    fill: #ffcf8733;
  }
  .chart .flown {
    stroke: var(--amber);
    stroke-width: 2;
  }
  .chart .speed {
    stroke: #8fd0ff;
    stroke-width: 1.5;
  }
  .chart .cursor {
    stroke: var(--cream);
    stroke-width: 2;
  }
  .names {
    position: absolute;
    top: 6px;
    left: 14px;
    display: flex;
    gap: 14px;
    font-size: 13.5px;
  }
  .amber {
    color: var(--amber);
  }
  .blue {
    color: #8fd0ff;
  }
  .touch {
    position: absolute;
    top: 6px;
    font-size: 13.5px;
    translate: -50% 0;
  }
  .chart input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    cursor: ew-resize;
    opacity: 0;
  }
  .acts {
    position: absolute;
    bottom: 36px;
    left: 40px;
    display: flex;
    gap: 7px;
  }
  .acts button {
    padding: 9px 18px 11px;
    border-radius: var(--r-button);
    font-size: 17px;
    font-weight: 600;
  }
  .act:hover {
    background: #2b363b;
  }
  .marks {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .mark {
    position: absolute;
    top: 0;
    left: 0;
    font-size: 14.5px;
    line-height: 1.3;
    white-space: nowrap;
  }
  .mark i {
    position: absolute;
    top: -4px;
    left: -4px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--cream);
  }
  .mark u {
    position: absolute;
    bottom: 4px;
    left: -0.5px;
    width: 1px;
    height: var(--mast);
    background: var(--cream);
  }
  .mark p {
    position: absolute;
    bottom: calc(var(--mast) + 4px);
    left: 0;
    padding: 5px 12px 6px;
    border-radius: var(--r-item);
    translate: -14px 0;
  }
  /* The words before the last ones go to the other side, or the last mast would cross them. */
  .mark.left p {
    translate: calc(-100% + 14px) 0;
  }
  .mark b {
    display: block;
    font-size: 15.5px;
    font-weight: 600;
  }
  .mark.warn i {
    background: var(--amber);
  }
  .mark.warn b {
    color: var(--amber);
  }
  @media (max-width: 720px) {
    .score,
    .chart,
    .acts {
      right: 14px;
      left: 14px;
    }
    .parts,
    .readings,
    .marks {
      display: none;
    }
    .acts {
      flex-wrap: wrap;
      bottom: 10px;
    }
  }
</style>
