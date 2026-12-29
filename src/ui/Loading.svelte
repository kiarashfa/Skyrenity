<script lang="ts">
  import { onMount } from 'svelte';
  import type { Progress } from '../app/simulator.ts';
  import { KNOWLEDGE } from '../data/knowledge.ts';

  let {
    from,
    to,
    progress,
    share,
    gone,
  }: {
    from: string;
    to: string | null;
    progress: Progress;
    /** Share of everything that is here, 0 to 1. */
    share: number;
    /** The way down has begun. */
    gone: boolean;
  } = $props();

  let fact = $state(0);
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

  onMount(() => {
    fact = Math.floor(Math.random() * KNOWLEDGE.length);
    const next = setInterval(() => (fact = (fact + 1) % KNOWLEDGE.length), 9000);
    return () => clearInterval(next);
  });
</script>

<div class="loading" class:gone>
  <div class="words">
    <h1>{from}</h1>
    {#if to}<p class="to">to {to}</p>{/if}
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
    background: linear-gradient(90deg, #0b1114b8, #0b111400 46%);
    transition: opacity 0.7s;
  }
  .gone {
    opacity: 0;
  }
  .words {
    position: absolute;
    bottom: 44px;
    left: 48px;
    width: min(470px, 100% - 48px);
    text-shadow: 0 1px 6px #0b1114a0;
  }
  h1 {
    font-size: 54px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.05;
    text-wrap: balance;
  }
  .to {
    font-size: 26px;
    font-weight: 500;
  }
  .fact {
    min-height: 4.5em;
    margin: 18px 0;
    font-size: 18px;
    text-wrap: pretty;
  }
  .bar {
    height: 3px;
    overflow: hidden;
    border-radius: 2px;
    background: #fff8ec38;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--amber);
    transform-origin: left;
    transition: transform 0.25s ease-out;
  }
  .numbers {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    margin-top: 8px;
    font-size: 16px;
    font-variant-numeric: tabular-nums;
  }
</style>
