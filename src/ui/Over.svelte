<script lang="ts">
  import type { Cause } from '../game/cause.ts';

  interface Props {
    cause: Cause;
    /** Seconds before the end at which it began. */
    ago: number;
    /** Seconds one can go back at all. */
    past: number;
    /** Name of the page the way out leads to. */
    home: string;
    /** What going back means for a challenge, or null. */
    note: string | null;
    onback: (seconds: number) => void;
    onwatch: () => void;
    onagain: () => void;
    onend: () => void;
  }
  let { cause, ago, past, home, note, onback, onwatch, onagain, onend }: Props = $props();

  const steps = $derived([10, 30, 60].filter((s, k) => !k || past > s * 0.6));
  /** The shortest way back that reaches a moment before it went wrong. */
  const best = $derived(steps.find((s) => s >= ago + 4) ?? steps.at(-1)!);
</script>

<div class="calm"></div>
<div class="over panel" role="alertdialog" aria-label="The flight is over">
  <h2>{cause.what}</h2>
  {#if cause.help}<p>{cause.help}</p>{/if}
  {#if ago >= 2}<p class="when">It began {Math.round(ago)} seconds before the end.</p>{/if}
  {#if note}<p class="when">{note}</p>{/if}
  <p class="back">Go back</p>
  <div class="steps">
    {#each steps as s (s)}
      {#if s === best}
        <button type="button" class="go" data-first onclick={() => onback(s)}>{s} seconds</button>
      {:else}
        <button type="button" class="plain" onclick={() => onback(s)}>{s} seconds</button>
      {/if}
    {/each}
  </div>
  <div class="more">
    <button type="button" class="plain" onclick={onwatch}>See how it began</button>
    <button type="button" class="plain" onclick={onagain}>Start again</button>
    <button type="button" class="plain" onclick={onend}>Back to the {home}</button>
  </div>
</div>

<style>
  .calm {
    position: absolute;
    inset: 0;
    background: #0b1114a6;
    animation: calm 1.6s ease-out both;
  }
  .over {
    position: absolute;
    top: 50%;
    left: 50%;
    width: min(500px, 100% - 28px);
    padding: 26px 28px 26px;
    animation: calm 0.8s 0.9s ease-out both;
    translate: -50% -50%;
  }
  @keyframes calm {
    from {
      opacity: 0;
    }
  }
  h2 {
    font-size: 25px;
    text-wrap: balance;
  }
  p {
    margin-top: 9px;
    text-wrap: pretty;
  }
  .when {
    color: var(--soft);
    font-size: 16px;
  }
  .back {
    margin-top: 20px;
    font-weight: 600;
  }
  .steps,
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .steps button {
    padding: 9px 18px 11px;
    border-radius: var(--r-button);
    font-size: 17px;
    font-weight: 600;
  }
  .more {
    padding-top: 16px;
    border-top: 1px solid var(--hair);
    margin-top: 18px;
  }
  .more button {
    padding: 6px 13px 8px;
    font-size: 16px;
  }
  @media (prefers-reduced-motion: reduce) {
    .calm,
    .over {
      animation: none;
    }
  }
</style>
