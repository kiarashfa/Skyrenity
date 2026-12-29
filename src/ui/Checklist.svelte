<script lang="ts">
  import type { CheckView } from '../app/checklists.ts';
  import type { ControlPart } from '../render/cockpit/controls.ts';

  let {
    check,
    onstep,
    onswitch,
    onshow,
    onclose,
  }: {
    check: CheckView;
    /** To the next list, or back. */
    onstep: (step: number) => void;
    /** To the lists for trouble, or back to the normal ones. */
    onswitch: (emergency: boolean) => void;
    /** Points at the control of a line. */
    onshow: (part: ControlPart) => void;
    onclose: () => void;
  } = $props();
</script>

<section class="checklist" aria-label="Checklist">
  <header>
    <button aria-label="Previous checklist" disabled={check.index === 0} onclick={() => onstep(-1)}>
      ‹
    </button>
    <h2>{check.name}</h2>
    <button
      aria-label="Next checklist"
      disabled={check.index === check.count - 1}
      onclick={() => onstep(1)}>›</button
    >
  </header>
  <ol>
    {#each check.lines as line, k (k)}
      <li class={line.done ? 'done' : ''}>
        <span class="tick" aria-hidden="true">{line.done ? '✓' : ''}</span>
        {#if line.part}
          <button class="line" title="Show it" onclick={() => onshow(line.part!)}>
            <b>{line.what}</b> <span>{line.want}</span>
          </button>
        {:else}
          <p class="line"><b>{line.what}</b> <span>{line.want}</span></p>
        {/if}
        <span class="sr-only">{line.done ? 'done' : 'open'}</span>
      </li>
    {/each}
  </ol>
  <div class="row">
    <button class="close" onclick={() => onswitch(!check.emergency)}>
      {check.emergency ? 'Normal lists' : 'Emergency lists'}
    </button>
    <button class="close" onclick={onclose}>Close (2)</button>
  </div>
</section>

<style>
  .checklist {
    position: absolute;
    top: 3.6rem;
    left: 1rem;
    width: min(23rem, 100% - 2rem);
    max-height: calc(100% - 8rem);
    overflow: auto;
    padding: 0.6rem 0.9rem 0.8rem;
    border-radius: 0.4rem;
    background: #0a0c10d9;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
    text-align: center;
  }
  header button {
    width: 2rem;
    height: 2rem;
    border-radius: 0.3rem;
    font-size: 1.3rem;
    line-height: 1;
    cursor: pointer;
  }
  header button:disabled {
    opacity: 0.3;
    cursor: default;
  }
  ol {
    margin: 0.4rem 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    border-top: 1px solid var(--line);
  }
  .tick {
    flex: 0 0 1rem;
    color: #8fd694;
    font-weight: 700;
  }
  .line {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 0.75rem;
    margin: 0;
    padding: 0.26rem 0;
    text-align: left;
  }
  button.line {
    cursor: pointer;
  }
  button.line:hover b {
    text-decoration: underline;
  }
  .line b {
    font-weight: 600;
  }
  .line span {
    color: var(--quiet);
    font-size: 0.92rem;
  }
  .done .line {
    opacity: 0.55;
  }
  .row {
    display: flex;
    gap: 0.6rem;
  }
  .close {
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
</style>
