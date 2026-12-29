<script lang="ts">
  import { type Challenge, MEDALS } from '../../game/challenge.ts';
  import Medal from './Medal.svelte';

  /** Points from 0 to 100 with the three medals where they begin. */
  let { task, points }: { task: Pick<Challenge, 'medals'>; points: number | null } = $props();
  const words = $derived(
    task.medals.map((m, k) => `${['Bronze', 'Silver', 'Gold'][k]} from ${m}`).join(', '),
  );
</script>

<div class="scale" role="img" aria-label={`${words}. ${points === null ? '' : `Now ${points}.`}`}>
  <i class="bar"><u style:width={`${points ?? 0}%`}></u></i>
  {#each task.medals as m, k (k)}
    <span style:left={`${m}%`}><Medal medal={MEDALS[k]!} size={15} /><small>{m}</small></span>
  {/each}
</div>

<style>
  .scale {
    position: relative;
    height: 44px;
    margin-top: 20px;
  }
  .bar {
    position: absolute;
    top: 6px;
    right: 0;
    left: 0;
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--hair);
  }
  u {
    display: block;
    height: 100%;
    background: var(--amber);
    transition: width 0.9s ease-out;
  }
  span {
    position: absolute;
    top: 0;
    display: grid;
    justify-items: center;
    gap: 3px;
    line-height: 1;
    translate: -50% 0;
  }
  small {
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
</style>
