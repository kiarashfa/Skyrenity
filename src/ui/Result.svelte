<script lang="ts">
  import type { Finished } from '../app/simulator.ts';
  import { type Challenge, medalOf } from '../game/challenge.ts';
  import Medal from './parts/Medal.svelte';
  import Scale from './parts/Scale.svelte';

  interface Props {
    result: Finished;
    task: Challenge;
    /** Points of the best run before this one, or null. */
    best: number | null;
    /** This was the one try of the day. */
    counted: boolean;
    /** The landing at its end can be looked at. */
    landed: boolean;
    onagain: () => void;
    ondebrief: () => void;
    onflyon: () => void;
    onend: () => void;
  }
  let {
    result: r,
    task,
    best,
    counted,
    landed,
    onagain,
    ondebrief,
    onflyon,
    onend,
  }: Props = $props();

  const medal = $derived(r.lost ? null : medalOf(task, r.points));
  const next = $derived(task.medals.find((m) => r.points < m));
  const words = $derived.by(() => {
    if (r.lost) return r.lost;
    if (!r.valid) return 'You went back in time, so this run was practice and is not kept.';
    if (best === null) return counted ? 'That is your result for today.' : 'Your first result.';
    const more = r.points - best;
    if (more > 0) return `Your best so far, by ${more}.`;
    return more ? `${-more} below your best.` : 'As good as your best.';
  });
</script>

<div class="end panel" role="dialog" aria-label="How it went" data-layer>
  <p class="small">{task.name}</p>
  <h2>
    {#if !r.lost}<Medal {medal} size={34} /><b>{r.points}</b><span>points</span>
    {:else}Not this time{/if}
  </h2>
  <p>{words}</p>
  {#if !r.lost}
    <Scale {task} points={r.points} />
    <ul>
      {#each r.parts as p (p.name)}
        <li><span>{p.name}<small>{p.text}</small></span><b>{p.points} / {p.most}</b></li>
      {/each}
    </ul>
    {#if next}<p class="small">{next - r.points} more for the next medal</p>{/if}
  {/if}
  <div class="acts">
    <button type="button" class="go" data-first onclick={onagain}
      >{counted ? 'Once more, for practice' : 'Once more'}</button
    >
    {#if landed}
      <button type="button" class="plain" onclick={ondebrief}>The landing</button>
    {/if}
    <button type="button" class="plain" onclick={onflyon}>Fly on</button>
    <button type="button" class="plain" onclick={onend}>Back to the challenges</button>
  </div>
</div>

<style>
  .end {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 4;
    width: min(500px, 100% - 28px);
    padding: 22px 28px 26px;
    translate: -50% -50%;
  }
  h2 {
    display: flex;
    gap: 13px;
    align-items: center;
    margin: 5px 0 6px;
    font-size: 30px;
  }
  h2 b {
    font-size: 54px;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  h2 span {
    align-self: end;
    padding-bottom: 5px;
    font-size: 18px;
    font-weight: 500;
  }
  .small,
  small {
    color: var(--soft);
    font-size: 14.5px;
  }
  small {
    display: block;
  }
  ul {
    border-top: 1px solid var(--hair);
    margin: 8px 0 10px;
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 14px;
    align-items: baseline;
    padding: 7px 0;
    border-bottom: 1px solid var(--hair);
    line-height: 1.3;
  }
  li b {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
    margin-top: 17px;
  }
  .acts button {
    flex: 1 0 auto;
    padding: 9px 15px 11px;
    border-radius: var(--r-button);
    font-size: 16.5px;
  }
  .acts .go {
    flex: 1 0 100%;
    font-size: 19px;
  }
</style>
