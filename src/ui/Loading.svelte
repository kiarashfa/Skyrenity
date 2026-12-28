<script lang="ts">
  import { onMount } from 'svelte';
  import type { Chart, Progress } from '../app/simulator.ts';
  import { STARTS } from '../app/start-places.ts';
  import { KNOWLEDGE, type PlaceId, PLACES } from '../data/places.ts';
  import { latToV } from '../sim/math/mercator.ts';

  let {
    place,
    progress,
    chart,
  }: {
    place: PlaceId;
    progress: Progress;
    chart: Chart | null;
  } = $props();

  const info = $derived(PLACES.find((p) => p.id === place)!);
  const start = $derived(STARTS[place]);
  /** Never goes back, even when more turns out to be needed. */
  let share = $state(0);
  let fact = $state(0);
  let canvas = $state<HTMLCanvasElement>();
  /** Pieces of ground that have arrived: west, north and side. */
  const tiles: [number, number, number][] = [];
  let drawn = 0;

  $effect(() => {
    share = Math.max(share, Math.min(1, progress.loaded / Math.max(1, progress.total)));
  });
  const megabytes = $derived(
    progress.stage === 'picture'
      ? 'Getting the picture ready'
      : `${progress.loaded.toFixed(0)} of ${progress.total.toFixed(0)} MB`,
  );
  const source = $derived(
    progress.loaded < 1 || progress.stage === 'picture'
      ? ''
      : progress.network < progress.loaded * 0.02
        ? 'from this computer'
        : progress.network < progress.loaded * 0.9
          ? `${progress.network.toFixed(0)} MB over the network`
          : '',
  );

  /** A piece of the ground has arrived. */
  export function tile(west: number, north: number, side: number): void {
    tiles.push([west, north, side]);
  }

  /** The part of the map that is shown: middle and height of the picture, rad. */
  function frame(c: Chart, wide: number, high: number) {
    // About half of the region in height.
    const span = (c.north - c.south) * 0.55;
    const [u, v] = [start.at.lon, latToV(start.at.lat)];
    const width = (span * wide) / high;
    const inside = (x: number, low: number, top: number, size: number) =>
      size > top - low ? (low + top) / 2 : Math.max(low + size / 2, Math.min(top - size / 2, x));
    // The place stands right of the middle, because the words are on the left.
    const shift = wide > high ? width * 0.16 : 0;
    return {
      u: inside(u - shift, c.west, c.east, width),
      v: inside(v, c.south, c.north, span),
      scale: high / span,
    };
  }

  function draw(all: boolean): void {
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen || !chart) return;
    const c = chart;
    const [w, h] = [canvas.width, canvas.height];
    const f = frame(c, w, h);
    const x = (u: number) => w / 2 + (u - f.u) * f.scale;
    const y = (v: number) => h / 2 - (v - f.v) * f.scale;
    const { width, height } = c.picture;
    const whole: [number, number, number, number] = [
      x(c.west),
      y(c.north),
      (c.east - c.west) * f.scale,
      (c.north - c.south) * f.scale,
    ];
    if (all) {
      pen.fillStyle = '#0a141d';
      pen.fillRect(0, 0, w, h);
      pen.drawImage(c.picture, ...whole);
      pen.fillStyle = '#070b1099';
      pen.fillRect(0, 0, w, h);
      drawn = 0;
    }
    // Ground that is here lies in full light: large pieces a little, small ones more.
    for (; drawn < tiles.length; drawn++) {
      const [west, north, side] = tiles[drawn]!;
      const z = Math.round(Math.log2((2 * Math.PI) / side));
      if (z < 9) continue;
      const [px, py] = [
        ((west - c.west) / (c.east - c.west)) * width,
        ((c.north - north) / (c.north - c.south)) * height,
      ];
      const size = (side / (c.east - c.west)) * width;
      pen.globalAlpha = z < 11 ? 0.25 : z < 13 ? 0.45 : 0.75;
      pen.drawImage(
        c.picture,
        px,
        py,
        size,
        size,
        x(west),
        y(north),
        side * f.scale,
        side * f.scale,
      );
      pen.globalAlpha = 1;
    }
  }

  /** Where the aircraft and the airports are, in shares of the picture. */
  let size = $state({ w: 1, h: 1 });
  const marks = $derived.by(() => {
    if (!chart || size.w < 2) return null;
    const f = frame(chart, size.w, size.h);
    const at = (lat: number, lon: number) => ({
      x: size.w / 2 + (lon - f.u) * f.scale,
      y: size.h / 2 - (latToV(lat) - f.v) * f.scale,
    });
    const names = (chart.airports ?? [])
      .map((a) => ({ ...a, ...at(a.lat, a.lon) }))
      // Names need room to the right.
      .filter((a) => a.x > 12 && a.x < size.w - 100 && a.y > 12 && a.y < size.h - 12);
    return { own: at(start.at.lat, start.at.lon), names };
  });

  onMount(() => {
    fact = Math.floor(Math.random() * KNOWLEDGE.length);
    const next = setInterval(() => (fact = (fact + 1) % KNOWLEDGE.length), 9000);
    const light = setInterval(() => draw(false), 120);
    const watcher = new ResizeObserver(() => {
      if (!canvas) return;
      const r = devicePixelRatio;
      size = { w: canvas.clientWidth, h: canvas.clientHeight };
      canvas.width = Math.round(size.w * r);
      canvas.height = Math.round(size.h * r);
      draw(true);
    });
    if (canvas) watcher.observe(canvas);
    return () => {
      clearInterval(next);
      clearInterval(light);
      watcher.disconnect();
    };
  });
  $effect(() => {
    if (chart) draw(true);
  });
</script>

<div class="loading">
  <canvas bind:this={canvas} class="map" aria-hidden="true"></canvas>
  {#if marks}
    <svg class="marks" aria-hidden="true" viewBox="0 0 {size.w} {size.h}">
      {#each marks.names as a (a.ident)}
        <g class="airport" class:own={a.ident === info.airport}>
          <circle cx={a.x} cy={a.y} r="4" />
          <text
            x={a.x + (a.ident === info.airport ? 18 : 9)}
            y={a.y + (a.ident === info.airport ? 20 : 4)}>{a.name}</text
          >
        </g>
      {/each}
      <g
        transform="translate({marks.own.x} {marks.own.y}) rotate({(start.heading * 180) / Math.PI})"
      >
        <line class="ahead" y1="-20" y2="-{Math.max(90, size.h * 0.22)}" />
        <path
          class="craft"
          d="M0-13c1.3 0 2 2 2 4.5v3.5l12 2.5v3L2 1l-.5 7 4 1.8V12L0 11l-5.5 1V9.8L-1.5 8-2 1-14 .5v-3L-2-5v-3.5C-2-11-1.3-13 0-13z"
        />
      </g>
    </svg>
  {/if}
  <div class="words">
    <h2>{info.name}</h2>
    <p class="facts">{info.facts.join(' · ')}</p>
    <p class="fact">{KNOWLEDGE[fact]}</p>
    <div
      class="bar"
      role="progressbar"
      aria-label="Loading the flight"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={Math.round(share * 100)}
      aria-valuetext={megabytes}
    >
      <i style:transform="scaleX({share})"></i>
    </div>
    <p class="numbers"><span>{megabytes}</span><span>{source}</span></p>
  </div>
</div>

<style>
  .loading {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: #0a141d;
  }
  .map,
  .marks {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .airport circle {
    fill: none;
    stroke: #cfe2ea;
    stroke-width: 1.5;
  }
  .airport text {
    fill: #cfe2ea;
    font-size: 13px;
    paint-order: stroke;
    stroke: #0a141dcc;
    stroke-width: 3px;
  }
  .airport.own circle {
    stroke: var(--accent);
  }
  .airport.own text {
    fill: var(--accent);
    font-weight: 600;
  }
  .ahead {
    stroke: var(--accent);
    stroke-width: 2;
    stroke-dasharray: 7 6;
  }
  .craft {
    fill: var(--accent);
    stroke: #0a141d;
    stroke-width: 1;
  }
  h2 {
    font-size: clamp(1.6rem, 1.1rem + 2vw, 2.6rem);
    font-weight: 600;
    line-height: 1.15;
    text-wrap: balance;
  }
  .facts {
    margin-top: 0.5rem;
    color: var(--quiet);
  }
  .fact {
    max-width: 34rem;
    min-height: 6.2em;
    margin: 1.75rem 0 1.25rem;
    text-wrap: pretty;
  }
  .bar {
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: #ffffff2e;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--accent);
    transform-origin: left;
    transition: transform 0.25s ease-out;
  }
  .numbers {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    margin-top: 0.55rem;
    font-variant-numeric: tabular-nums;
  }
  .numbers span + span {
    color: var(--quiet);
  }
  .words {
    position: absolute;
    z-index: 1;
    left: clamp(1.25rem, 5vw, 5rem);
    bottom: clamp(1.25rem, 6vh, 4rem);
    width: min(34rem, 100% - 2.5rem);
    text-shadow: 0 1px 3px #0a141d;
  }
  .loading::after {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top right, #0a141df2 8%, #0a141d99 34%, transparent 60%);
    content: '';
    pointer-events: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .bar i {
      transition: none;
    }
  }
</style>
