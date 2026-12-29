<script lang="ts">
  import type { Sketch } from '../../data/drawings.ts';

  let { sketch: s, label }: { sketch: Sketch; label: string } = $props();
  const FLOOR = 280;
  const id = $props.id();
  /** From above: middle, length, width and direction of the runway. */
  const [x = 0, y = 0, long = 0, wide = 0, turn = 0] = $derived(s.runway);
</script>

<svg viewBox="0 0 560 340" role="img" aria-label={label}>
  <defs>
    <marker
      id={`${id}-tip`}
      viewBox="0 0 8 8"
      refX="6"
      refY="4"
      markerWidth="7"
      markerHeight="7"
      orient="auto"
    >
      <path d="M0 0.6L7 4L0 7.4Z" class="tip" />
    </marker>
  </defs>
  {#if s.view === 'side'}
    <path d={`M0 ${FLOOR}H560`} class="ground" />
    <rect
      x={s.runway[0]}
      y={FLOOR - 2}
      width={s.runway[1]! - s.runway[0]!}
      height="7"
      class="strip"
    />
  {:else}
    <g transform={`rotate(${turn} ${x} ${y})`}>
      <rect x={x - long / 2} y={y - wide / 2} width={long} height={wide} class="strip" />
      <path d={`M${x - long / 2 + 12} ${y}H${x + long / 2 - 12}`} class="dash" />
    </g>
  {/if}
  {#if s.wrong}<path d={s.wrong} class="wrong" />{/if}
  <path d={s.way} class="way" />
  {#each s.arrows ?? [] as [x1, y1, x2, y2], k (k)}
    <path d={`M${x1} ${y1}L${x2} ${y2}`} class="arrow" marker-end={`url(#${id}-tip)`} />
  {/each}
  {#each s.craft as [cx, cy, nose], k (k)}
    <g transform={`translate(${cx} ${cy}) rotate(${nose})`} class="craft">
      {#if s.view === 'side'}
        <path d="M-33 -3L-33 -16L-26 -16L-18 -4L-5 -6L2 -12H13L20 -5L31 -3Q35 1 30 5L8 7L-6 6Z" />
        <path d="M-3 -14L15 -14.5V-11.5L-3 -11.5Z" />
        <path d="M4 7L1 13M24 5V13" class="leg" />
        <circle cx="1" cy="14" r="3.4" /><circle cx="24" cy="14" r="2.9" />
      {:else}
        <path
          d="M24 0Q24 -5 15 -5L10 -5V-31H1L-1 -4L-19 -2V-11H-26V11H-19V2L-1 4L1 31H10V5L15 5Q24 5 24 0Z"
        />
      {/if}
    </g>
  {/each}
  {#each s.words ?? [] as [x, y, text, soft] (text)}
    <text {x} {y} class={[soft && 'soft']}>{text}</text>
  {/each}
  {#each s.marks ?? [] as [x, y, toX, toY], k (k)}
    <path d={`M${x} ${y}L${toX} ${toY}`} class="lead" />
    <circle cx={x} cy={y} r="15" class="mark" />
    <text {x} y={y + 6} class="number">{k + 1}</text>
  {/each}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
  }
  path {
    fill: none;
  }
  .ground {
    stroke: #fff8ec66;
    stroke-width: 1.5;
  }
  .strip {
    fill: #fff8ec4d;
  }
  .dash {
    stroke: #17232acc;
    stroke-width: 2;
    stroke-dasharray: 14 10;
  }
  .way {
    stroke: var(--amber);
    stroke-width: 3;
    stroke-linejoin: round;
  }
  .wrong {
    stroke: #fff8ec80;
    stroke-width: 2;
    stroke-dasharray: 5 6;
  }
  .arrow,
  .lead {
    stroke: #fff8ecb3;
    stroke-width: 1.5;
  }
  .tip {
    fill: #fff8ecb3;
  }
  .craft path,
  .craft circle {
    fill: var(--cream);
  }
  .craft .leg {
    fill: none;
    stroke: var(--cream);
    stroke-width: 2;
  }
  .mark {
    fill: var(--amber);
  }
  text {
    fill: var(--cream);
    font-size: 17px;
    font-weight: 600;
    text-anchor: middle;
  }
  .soft {
    font-weight: 500;
    opacity: 0.72;
  }
  .number {
    fill: #17232a;
    font-size: 17px;
    font-weight: 700;
  }
</style>
