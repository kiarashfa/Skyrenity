<script lang="ts">
  import type { HudState } from '../app/simulator.ts';
  import type { Fault } from '../game/fault.ts';
  import Keys from './parts/Keys.svelte';

  interface Props {
    /** Points of this landing, or null beside a runway. */
    points: number | null;
    /** Points of all tries so far, this one last. */
    tries: readonly number[];
    fault: Fault | null;
    hands: HudState['hands'];
    onagain: () => void;
    onmore: () => void;
  }
  let { points, tries, fault, hands, onagain, onmore }: Props = $props();

  const last = $derived(tries.slice(-9));
  const best = $derived(Math.max(...tries.slice(0, -1), -1));
  const words = $derived(
    tries.length < 2
      ? 'First try'
      : `Try ${tries.length}${(points ?? 0) > best ? ', your best so far' : `, best ${best}`}`,
  );
</script>

<section class="tries panel" aria-label="This try">
  <b class="points">{points ?? '–'}</b>
  <div role="status">
    <p class="small">{words}</p>
    {#if fault}
      <p>{fault.say} Next time: <Keys text={fault.fix} {hands} /></p>
    {:else}
      <p>Nothing to put right. Do the next one the same way.</p>
    {/if}
  </div>
  {#if last.length > 1}
    <div class="bars" role="img" aria-label={`Points so far: ${last.join(', ')}`}>
      {#each last as v, k (k)}
        <i class={[k === last.length - 1 && 'now']} style:height={`${Math.max(4, v)}%`}></i>
      {/each}
    </div>
  {/if}
  <div class="acts">
    <button type="button" class="go" onclick={onagain}>Again<kbd>R</kbd></button>
    <button type="button" class="plain" onclick={onmore}>How it was<kbd>Enter</kbd></button>
  </div>
</section>

<style>
  .tries {
    position: absolute;
    bottom: 96px;
    left: 50%;
    display: grid;
    width: min(760px, 100% - 28px);
    padding: 15px 20px 16px 22px;
    grid-template-columns: auto 1fr auto auto;
    gap: 18px;
    align-items: center;
    translate: -50% 0;
  }
  .points {
    font-size: 50px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  .small {
    color: var(--soft);
    font-size: 14.5px;
  }
  p {
    font-size: 16.5px;
    line-height: 1.4;
    text-wrap: pretty;
  }
  .bars {
    display: flex;
    height: 54px;
    gap: 4px;
    align-items: flex-end;
  }
  .bars i {
    width: 7px;
    border-radius: 2px;
    background: #fff8ec59;
  }
  .bars .now {
    background: var(--amber);
  }
  .acts {
    display: grid;
    gap: 6px;
  }
  .acts button {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 13px 8px;
    border-radius: var(--r-button);
    font-size: 16px;
  }
  kbd {
    font: inherit;
    font-weight: 500;
    opacity: 0.65;
  }
  @media (max-width: 720px) {
    .tries {
      bottom: 14px;
      grid-template-columns: auto 1fr;
    }
    .acts {
      grid-column: 1 / -1;
      grid-template-columns: 1fr 1fr;
    }
    .bars {
      display: none;
    }
  }
</style>
