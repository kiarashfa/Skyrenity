<script lang="ts">
  import { wayBetween } from '../app/flight-plan.ts';
  import type { Gauge, HudState } from '../app/simulator.ts';
  import { type Prefs, STEPS } from './prefs.ts';
  import SmallMap from './SmallMap.svelte';

  interface Props {
    hud: HudState;
    step: number;
    /** Where the flight goes, or null; degrees. */
    to: { name: string; lat: number; lon: number } | null;
    units: Prefs['units'];
    /** The map and the levers have keys of their own; null follows the step. */
    map: boolean | null;
    levers: boolean | null;
    /** Shown in any case: a lesson speaks of it. */
    always?: readonly string[];
    /** The step has just been changed. */
    told: boolean;
    base: string;
  }
  let { hud, step, to, units, map, levers, always = [], told, base }: Props = $props();

  // The ring lies around the aircraft; the compass closes it above.
  const [X, Y, R] = [720, 560, 476];
  const DEG = Math.PI / 180;
  /** Turn of the compass for one degree of heading. */
  const FINE = 0.55;
  const metric = $derived(units === 'metric');

  const PEN = {
    ...{ fill: 'none', stroke: '#fff8ec', 'stroke-width': 2 },
    'aria-hidden': true,
  } as const;
  const pt = (a: number, r = R) =>
    `${(X + Math.sin(a * DEG) * r).toFixed(1)} ${(Y - Math.cos(a * DEG) * r).toFixed(1)}`;
  const arc = (a: number, b: number, r = R) =>
    `M${pt(a, r)}A${r} ${r} 0 0 ${b > a ? 1 : 0} ${pt(b, r)}`;
  const ticks = (a: number, b: number) =>
    Array.from({ length: 17 }, (_, i) => {
      const g = a + ((b - a) * i) / 16;
      return `M${pt(g)}L${pt(g, R + (i % 4 ? 7 : 13))}`;
    }).join('');
  /** From -30 to 390 degrees, so that north lies in the middle as well. */
  const rose = Array.from({ length: 96 }, (_, i) => -60 + i * 5);
  const roseTicks = rose
    .map((d) => `M${pt(d * FINE)}L${pt(d * FINE, R + (d % 10 ? 6 : 11))}`)
    .join('');
  const roseNames = rose
    .filter((d) => d % 30 === 0)
    .map((d) => {
      const at = (d + 360) % 360;
      return { a: d * FINE, name: { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[at] ?? String(at) };
    });
  const pointer = `M${pt(0, R + 1)}L${pt(-1, R + 17)}L${pt(1, R + 17)}Z`;
  const inner = `M${pt(0, R - 2)}L${pt(-1.1, R - 19)}L${pt(1.1, R - 19)}Z`;

  /** Least and most of the speed scale, and how high one height scale reaches. */
  const speeds = $derived(metric ? [80, 300] : [40, 160]);
  const reach = $derived(metric ? 500 : 2000);
  const kmh = $derived(metric ? 1.852 : 1);
  const meters = $derived(metric ? 0.3048 : 1);
  const nice = (v: number) => Math.round(v).toLocaleString('en-US');

  let speed = $state<HTMLElement>();
  let height = $state<HTMLElement>();
  let card = $state<SVGSVGElement>();
  let fast = $state<SVGPathElement>();
  let high = $state<SVGPathElement>();
  let climb = $state<SVGPathElement>();
  let low = $state(0);
  let little = $state<SmallMap>();

  const part = (v: number, a: number, b: number) => Math.min(1, Math.max(0, (v - a) / (b - a)));
  const speedAt = (v: number) => -116 + part(v, speeds[0]!, speeds[1]!) * 52;
  const say = (e: HTMLElement | undefined, text: string) => {
    if (e && e.textContent !== text) e.textContent = text;
  };

  /** Called for every picture: what moves must move smoothly. */
  export function move(g: Gauge): void {
    say(speed, nice(g.speedKt * kmh));
    const h = g.altitudeFt * meters;
    say(height, nice(Math.round(h / (metric ? 1 : 10)) * (metric ? 1 : 10)));
    if (card) card.style.transform = `rotate(${(-g.headingDeg * FINE).toFixed(3)}deg)`;
    fast?.setAttribute('transform', `rotate(${speedAt(g.speedKt * kmh).toFixed(2)} ${X} ${Y})`);
    const floor = Math.floor(Math.max(0, h) / reach) * reach;
    if (floor !== low) low = floor;
    const a = 116 - part(h, floor, floor + reach) * 52;
    high?.setAttribute('transform', `rotate(${a.toFixed(2)} ${X} ${Y})`);
    const c = Math.max(-1, Math.min(1, g.climbFpm / 1500)) * 14;
    climb?.setAttribute('d', Math.abs(c) > 0.4 ? arc(a, a - c, R - 9) : '');
    little?.move(g);
  }

  /** What has changed shows itself for a moment. */
  let since = $state({ power: -9, flaps: -9, trim: -9 });
  let now = $state(0);
  let was: { power: number; flaps: number; trim: number } | null = null;
  $effect(() => {
    const next = { power: hud.power, flaps: hud.flapsDeg, trim: hud.trim };
    now = performance.now() / 1000;
    const least = { power: 0.004, flaps: 0.1, trim: 0.004 };
    for (const k of ['power', 'flaps', 'trim'] as const) {
      // The co-pilot trims all the time; that is no news.
      if (k === 'trim' && !hud.own.trim) continue;
      if (was && Math.abs(was[k] - next[k]) > least[k]) since[k] = now;
    }
    was = next;
  });
  const soon = (k: keyof typeof since) => always.includes(k) || (step > 1 && now - since[k] < 2.6);

  const goal = $derived.by(() => {
    const s = to;
    if (!s) return null;
    const { nm, course } = wayBetween({ lat: hud.latDeg, lon: hud.lonDeg }, s);
    const off = ((((course - hud.northDeg - hud.headingDeg) % 360) + 540) % 360) - 180;
    const way = metric ? `${(nm * 1.852).toFixed(1)} km` : `${nm.toFixed(1)} nm`;
    return { name: s.name, way, at: Math.max(-46, Math.min(46, off)) * FINE };
  });
  const trim = $derived(
    Math.abs(hud.trim) < 0.005
      ? 'middle'
      : `${Math.abs(hud.trim * 100).toFixed(0)}% ${hud.trim < 0 ? 'down' : 'up'}`,
  );
  const rate = $derived(
    metric
      ? `${hud.climbFpm > 20 ? '+' : ''}${(hud.climbFpm * 0.00508).toFixed(1)} m/s`
      : `${hud.climbFpm > 20 ? '+' : ''}${nice(Math.round(hud.climbFpm / 20) * 20)} ft/min`,
  );
  /** Speeds of an approach with flaps, kt. */
  const best = $derived(hud.flapsDeg > 4 ? [65, 75].map((v) => speedAt(v * kmh)) : null);
  const scales = $derived(step > 2 && !hud.inside);
  const withMap = $derived(
    always.includes('map') || (step > 0 && (map ?? (step > 3 && !hud.inside))),
  );
  const withLevers = $derived(step > 0 && (levers ?? (step > 3 && !hud.inside)));
</script>

<!-- Not named after the ring: the styles of the site have a class of that name that draws an edge. -->
<div class={['halo', hud.inside && 'inside']} aria-label="Flight display" role="group">
  <!-- Three small drawings: one across the whole window would be drawn anew for every picture. -->
  <svg class={['left-scale', !scales && 'off']} viewBox="222 330 140 460" {...PEN}>
    <g class="shade">
      <path d={arc(-116, -64) + ticks(-116, -64)} opacity="0.75" />
      {#if best}<path d={arc(best[0]!, best[1]!, R - 6)} stroke="#8fe0a8" stroke-width="6" />{/if}
      <text x="308" y="771">{speeds[0]}</text>
      <text x="305" y="368">{speeds[1]}</text>
    </g>
    <path bind:this={fast} d={inner} class="amber shade" />
  </svg>
  <svg class={['right-scale', !scales && 'off']} viewBox="1078 330 140 460" {...PEN}>
    <g class="shade">
      <path d={arc(116, 64) + ticks(116, 64)} opacity="0.75" />
      <text x="1132" y="771" text-anchor="end">{nice(low)}</text>
      <text x="1135" y="368" text-anchor="end">{nice(low + reach)}</text>
    </g>
    <path bind:this={high} d={inner} class="amber shade" />
    <path bind:this={climb} stroke="#ffcf87" stroke-width="5" />
  </svg>
  <!-- The card is drawn once and only turned; its ends fade by a mask of the page. -->
  <div class={['compass', step < 2 && 'off']} aria-hidden="true">
    <svg bind:this={card} class="card" viewBox="220 60 1000 1000" {...PEN}>
      <g class="shade">
        <path d={roseTicks} opacity="0.85" />
        {#each roseNames as n (n.a)}
          <text x={X} y={Y - R + 24} text-anchor="middle" transform={`rotate(${n.a} ${X} ${Y})`}
            >{n.name}</text
          >
        {/each}
      </g>
    </svg>
    <svg class="line" viewBox="510 40 420 130" {...PEN}>
      <g class="shade">
        <path d={arc(-26, 26)} opacity="0.75" />
        {#if goal}
          <circle
            cx={X}
            cy={Y - R}
            r="6"
            fill="#ffcf87"
            stroke="#1c1508"
            stroke-width="1"
            transform={`rotate(${goal.at} ${X} ${Y})`}
          />
        {/if}
      </g>
    </svg>
  </div>
  <svg class={['nose', step < 2 && 'off']} viewBox="700 50 40 40" {...PEN}>
    <path d={pointer} class="amber shade" />
  </svg>

  <div class={['block', 'left', step < 1 && 'off']}>
    <b bind:this={speed}></b><span>{metric ? 'km/h' : 'kt'}</span>
    <p class={[!(step > 3 || soon('power')) && 'off']}>Power <b>{nice(hud.power * 100)}%</b></p>
    <p class={[!(step > 3 || (step > 1 && hud.flapsDeg > 1) || soon('flaps')) && 'off']}>
      Flaps <b>{nice(hud.flapsDeg)}°</b>
    </p>
    <p class={[!(step > 3 || soon('trim')) && 'off']}>Trim <b>{trim}</b></p>
  </div>
  <div class={['block', 'right', step < 1 && 'off']}>
    <b bind:this={height}></b><span>{metric ? 'm' : 'ft'}</span>
    <p class={[!(step > 3 || (step > 1 && Math.abs(hud.climbFpm) > 250)) && 'off']}>
      <b>{rate}</b>
    </p>
    <p class={[step < 4 && 'off']}>
      <svg
        class="wind"
        viewBox="0 0 16 16"
        aria-hidden="true"
        style:rotate={`${hud.windFrom - hud.headingDeg}deg`}
      >
        <path d="M8 1v13M3.5 9.5 8 14l4.5-4.5" />
      </svg>
      <b>{nice(hud.windKt * kmh)}</b>
      {metric ? 'km/h' : 'kt'} wind
    </p>
    <p class={[step < 4 && 'off']}><b>{nice(Math.round(hud.rpm / 10) * 10)}</b> rpm</p>
  </div>
</div>

<div class="ui corners">
  <div class="top">
    {#if step > 1 && goal && !hud.lesson && !hud.task}<p class="goal">{goal.name}</p>
      <p>{goal.way}</p>{/if}
    {#if step > 0 && hud.pilot}<p>Autopilot: <b>{hud.pilot}</b></p>{/if}
    {#if hud.wing}
      {@const { angleDeg, leftDeg, load } = hud.wing}
      <p>Angle to the air <b>{angleDeg.toFixed(0)}°</b></p>
      <p class={leftDeg < 1 ? 'torn' : leftDeg < 5 ? 'rising' : ''}>
        {#if leftDeg < 0.3}<b>Stalled</b>{:else}<b>{leftDeg.toFixed(0)}°</b> left to the stall{/if}
      </p>
      <p>Lift <b>{load.toFixed(1)}</b> times the weight</p>
    {/if}
    {#if hud.airFpm !== null}
      <p class={hud.airFpm > 60 ? 'rising' : hud.airFpm < -60 ? 'sinking' : ''}>
        Air <b>{hud.airFpm >= 10 ? '+' : ''}{Math.round(hud.airFpm / 20) * 20 || 0}</b> ft/min
      </p>
    {/if}
  </div>
  {#if withMap}
    <div class="map"><SmallMap bind:this={little} {base} {hud} /></div>
  {/if}
  {#if withLevers}
    <div class="levers">
      {#each [['Power', hud.power], ['Propeller', hud.propeller], ['Flaps', hud.flapsDeg / 30], ['Trim', (hud.trim + 1) / 2]] as const as [name, v] (name)}
        <p>
          <i style:--v={Math.min(1, Math.max(0, v))}></i>{name}
        </p>
      {/each}
    </div>
  {/if}
  <div class={['step', 'panel', told && 'on']} role="status">
    {#if told}
      <span aria-hidden="true">
        {#each STEPS.slice(1) as s, k (s)}<i class={[k < step && 'on']}></i>{/each}
      </span>
      {STEPS[step]}
    {/if}
  </div>
</div>

<style>
  /* It grows with the height of the window, as the aircraft in the middle does. */
  .halo {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 1440px;
    height: 900px;
    transform: translate(-50%, -50%) scale(var(--ring, 1));
    pointer-events: none;
  }
  .halo > svg {
    position: absolute;
    overflow: visible;
    transition: opacity 0.3s;
  }
  /* Inside the drawings, so that only what moves is drawn again. */
  .shade {
    filter: drop-shadow(0 1px 3px #0b1114b0);
  }
  .left-scale,
  .right-scale {
    top: 330px;
    left: 222px;
    width: 140px;
    height: 460px;
  }
  .right-scale {
    left: 1078px;
  }
  .compass {
    position: absolute;
    top: 40px;
    left: 510px;
    width: 420px;
    height: 130px;
    overflow: hidden;
    transition: opacity 0.3s;
    mask-image: linear-gradient(90deg, transparent, #000 16%, #000 84%, transparent);
  }
  .compass svg {
    position: absolute;
    inset: 0;
  }
  .compass .card {
    top: 20px;
    left: -290px;
    width: 1000px;
    height: 1000px;
    transform-origin: 500px 500px;
    will-change: transform;
  }
  .nose {
    top: 50px;
    left: 700px;
    width: 40px;
    height: 40px;
  }
  .halo .off {
    opacity: 0;
  }
  .off {
    opacity: 0;
  }
  p,
  .block {
    transition: opacity 0.3s;
  }
  .amber {
    fill: var(--amber);
    stroke: none;
  }
  text {
    fill: var(--cream);
    stroke: none;
    font-size: 14.5px;
    font-variant-numeric: tabular-nums;
  }
  .card text {
    font-size: 18px;
    font-weight: 600;
  }
  .block {
    position: absolute;
    top: 508px;
    text-shadow: 0 1px 5px #0b1114b8;
  }
  .block > b {
    font-size: 45px;
    font-weight: 600;
    letter-spacing: -0.025em;
    line-height: 1;
  }
  .block > span {
    margin-left: 6px;
    font-size: 16px;
  }
  .block p {
    margin-top: 2px;
    font-size: 16px;
    white-space: nowrap;
  }
  b {
    font-variant-numeric: tabular-nums;
  }
  .left {
    right: 1214px;
    text-align: right;
  }
  .right {
    left: 1214px;
  }
  /* From the seat the dials tell more; the numbers stay beside the compass. */
  .inside .block {
    top: 66px;
  }
  .inside .left {
    right: 960px;
  }
  .inside .right {
    left: 960px;
  }
  .wind {
    display: inline-block;
    width: 15px;
    height: 15px;
    margin-right: 3px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    vertical-align: -2px;
  }
  .corners,
  .corners > * {
    pointer-events: none;
  }
  .top {
    position: absolute;
    top: 30px;
    left: 40px;
    font-size: 16px;
    text-shadow: 0 1px 5px #0b1114b8;
  }
  .goal {
    font-size: 22px;
    font-weight: 600;
    line-height: 1.25;
  }
  .rising {
    color: #ffb27a;
  }
  .torn {
    color: #ff8a70;
  }
  .sinking {
    color: #9cc6ff;
  }
  .map {
    position: absolute;
    bottom: 36px;
    left: 40px;
  }
  .levers {
    position: absolute;
    right: 26px;
    bottom: 40px;
    display: flex;
    gap: 4px;
    font-size: 14px;
    text-align: center;
    text-shadow: 0 1px 4px #0b1114c0;
  }
  .levers p {
    width: 62px;
  }
  .levers i {
    position: relative;
    display: block;
    width: 3px;
    height: 104px;
    margin: 0 auto 8px;
    border-radius: 2px;
    background: #fff8ec55;
  }
  .levers i::after {
    position: absolute;
    bottom: calc(var(--v) * (100% - 8px));
    left: -10px;
    width: 23px;
    height: 8px;
    border-radius: 3px;
    background: var(--cream);
    content: '';
  }
  .levers p:nth-child(2) i::after {
    background: #8fc4ff;
  }
  .levers p:nth-child(4) i::after {
    background: var(--amber);
  }
  .step {
    position: absolute;
    bottom: 44px;
    left: 50%;
    padding: 9px 18px 10px;
    font-weight: 600;
    text-align: center;
    /* Not only see-through: its blur would be worked out for every picture. */
    visibility: hidden;
    opacity: 0;
    transition:
      opacity 0.35s,
      visibility 0.35s;
    translate: -50% 0;
  }
  .step.on {
    visibility: visible;
    opacity: 1;
  }
  .step span {
    display: flex;
    gap: 6px;
    justify-content: center;
    margin-bottom: 6px;
  }
  .step i {
    width: 26px;
    height: 3px;
    border-radius: 2px;
    background: #fff8ec40;
  }
  .step i.on {
    background: var(--amber);
  }
</style>
