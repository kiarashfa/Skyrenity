<script lang="ts">
  import { tick } from 'svelte';
  import type { Drawing } from '../data/drawings.ts';
  import Sketch from './parts/Sketch.svelte';

  interface Props {
    name: string;
    drawing: Drawing;
    onfly: () => void;
    onback: () => void;
  }
  let { name, drawing, onfly, onback }: Props = $props();

  let page = $state(0);
  const ideas = $derived(drawing.ideas ?? []);
  const idea = $derived(ideas[page - 1]);
  const last = $derived(page === ideas.length);
  let root = $state<HTMLElement>();
  /** The main button of the other page is another one: whoever uses keys goes on from there. */
  function turn(by: number) {
    page += by;
    void tick().then(() => root?.querySelector<HTMLElement>('[data-first]')?.focus());
  }
</script>

<div class="veil"></div>
<div
  bind:this={root}
  class="briefing panel"
  role="dialog"
  aria-label={`Before the lesson: ${name}`}
  data-layer
>
  <div class="art">
    <Sketch
      sketch={idea?.sketch ?? drawing.sketch}
      label={idea ? `Drawing: ${idea.name}` : `Drawing of the lesson ${name}`}
    />
  </div>
  <div class="words">
    {#if idea}
      <p class="small">New in this lesson</p>
      <h2>{idea.name}</h2>
      <p class="text">{idea.text}</p>
    {:else}
      <p class="small">What you will do</p>
      <h2>{name}</h2>
      <ol>
        {#each drawing.steps as s, k (k)}
          <li><i aria-hidden="true">{k + 1}</i><span>{s}</span></li>
        {/each}
      </ol>
    {/if}
  </div>
  <div class="acts">
    {#if last}
      <button type="button" class="go" data-first onclick={onfly}>Fly</button>
    {:else}
      <button type="button" class="go" data-first onclick={() => turn(1)}>Next</button>
      <button type="button" class="plain" onclick={onfly}>Fly now</button>
    {/if}
    <button type="button" class="plain" onclick={() => (page ? turn(-1) : onback())}>Back</button>
    {#if ideas.length}
      <span class="dots" role="img" aria-label={`Page ${page + 1} of ${ideas.length + 1}`}>
        {#each { length: ideas.length + 1 }, k (k)}<i class={[k === page && 'now']}></i>{/each}
      </span>
    {/if}
  </div>
</div>

<style>
  .briefing {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 6;
    display: grid;
    width: min(1040px, 100% - 28px);
    max-height: calc(100% - 28px);
    padding: 26px 30px 26px;
    overflow: auto;
    grid-template-columns: 1.28fr 1fr;
    gap: 6px 36px;
    align-items: center;
    translate: -50% -50%;
  }
  .words {
    align-self: start;
    min-height: 330px;
    padding-top: 8px;
  }
  .small {
    color: var(--soft);
    font-size: 14.5px;
  }
  h2 {
    margin-bottom: 14px;
    font-size: 30px;
  }
  .text {
    font-size: 18.5px;
    line-height: 1.5;
    text-wrap: pretty;
  }
  li {
    display: flex;
    gap: 13px;
    margin-top: 12px;
    font-size: 17.5px;
    line-height: 1.4;
    text-wrap: pretty;
  }
  li i {
    display: grid;
    width: 26px;
    height: 26px;
    flex: none;
    border-radius: 50%;
    background: var(--amber);
    color: #17232a;
    font-size: 15px;
    font-style: normal;
    font-weight: 700;
    place-items: center;
  }
  .acts {
    display: flex;
    grid-column: 1 / -1;
    gap: 9px;
    align-items: center;
    padding-top: 14px;
  }
  .acts button {
    padding: 9px 20px 11px;
    border-radius: var(--r-button);
    font-size: 17px;
  }
  .acts .go {
    min-width: 150px;
    font-size: 20px;
  }
  .dots {
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
  .dots i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #fff8ec40;
  }
  .dots .now {
    background: var(--amber);
  }
  @media (max-width: 860px) {
    .briefing {
      grid-template-columns: 1fr;
      padding: 16px 18px 18px;
    }
    .words {
      min-height: 0;
    }
  }
</style>
