<script lang="ts">
  import type { HudState } from '../app/simulator.ts';
  import { type Challenge, clock } from '../game/challenge.ts';

  interface Props {
    view: NonNullable<HudState['task']>;
    task: Challenge;
    /** This is the one try of the day. */
    counts: boolean;
    /** Points to beat, and whether that way flies along as a ghost. */
    best: number | null;
    ghost: boolean;
    ongo: () => void;
  }
  let { view: v, task, counts, best, ghost, ongo }: Props = $props();

  const whole = (n: number) => (Math.round(n) || 0).toLocaleString('en-US');
  const tens = (n: number) => (Math.round(n / 10) * 10 || 0).toLocaleString('en-US');
  const dots = (n: number, a: string, b: string) =>
    Math.abs(n) < 0.1 ? 'middle' : `${Math.abs(n * 5).toFixed(1)} dots ${n < 0 ? a : b}`;
  /** Names of the measures and how they are written. */
  const READ: Record<string, [name: string, say: (n: number) => string]> = {
    time: ['Time', clock],
    speedKt: ['Speed', (n) => `${whole(n)} kt`],
    heightFt: ['Height', (n) => `${tens(n)} ft`],
    aglFt: ['Above the ground', (n) => `${whole(n)} ft`],
    sideFt: [
      'From the line',
      (n) => (Math.abs(n) < 1 ? '0 ft' : `${whole(Math.abs(n))} ft ${n < 0 ? 'left' : 'right'}`),
    ],
    pastFt: ['Runway used', (n) => `${tens(Math.max(0, n))} ft`],
    needle: ['Upright needle', (n) => dots(n, 'left', 'right')],
    glide: ['Level needle', (n) => dots(n, 'down', 'up')],
    leaderFt: ['Distance', (n) => `${tens(n)} ft`],
    usedGal: ['Used', (n) => `${n.toFixed(2)} gallons`],
  };
</script>

{#if v.phase === 'ready'}
  <section class="task panel" aria-label={task.name} data-layer>
    <p class="small">
      {counts ? 'Your try for today' : best === null ? task.kind : `Your best: ${best} points`}
    </p>
    <h2>{task.name}</h2>
    <ul>
      {#each task.goals as g (g)}<li>{g}</li>{/each}
    </ul>
    {#if ghost}<p class="note">Your best run flies along, in green.</p>{/if}
    <button type="button" class="go" data-first onclick={ongo}>Go</button>
  </section>
{:else if v.phase === 'fly'}
  <section class="task panel" aria-label={task.name}>
    <p class="small">
      <span>{task.name}</span>
      {#if v.gates}
        <span
          >Ring {Math.min(v.gates, v.gate + 1)} of {v.gates}{v.missed
            ? `, ${v.missed} missed`
            : ''}</span
        >
      {/if}
    </p>
    <p class="read">
      {#each v.read as r (r.name)}
        {@const [name, say] = READ[r.name] ?? [r.name, whole]}
        <span>{name} <b>{say(r.value)}</b></span>
      {/each}
    </p>
  </section>
{/if}

<style>
  .task {
    position: absolute;
    top: 40px;
    left: 40px;
    z-index: 2;
    width: 344px;
    max-width: calc(100% - 28px);
    padding: 13px 20px 16px;
  }
  .small {
    display: flex;
    justify-content: space-between;
    color: var(--soft);
    font-size: 14.5px;
  }
  h2 {
    margin-top: 2px;
    font-size: 23px;
  }
  ul {
    margin-top: 9px;
  }
  li {
    position: relative;
    padding-left: 18px;
    margin-top: 4px;
    font-size: 16.5px;
    line-height: 1.35;
  }
  li::before {
    position: absolute;
    top: 0.46em;
    left: 1px;
    width: 8px;
    height: 8px;
    border: 1.5px solid var(--amber);
    border-radius: 50%;
    content: '';
  }
  .note {
    margin-top: 10px;
    color: #9ff5c9;
    font-size: 15.5px;
  }
  .go {
    padding: 7px 26px 9px;
    margin-top: 14px;
    font-size: 18px;
  }
  .read {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 18px;
    margin-top: 5px;
    font-size: 16.5px;
    font-variant-numeric: tabular-nums;
  }
  .read b {
    font-weight: 600;
  }
  @media (max-width: 720px) {
    .task {
      top: 14px;
      left: 14px;
    }
  }
</style>
