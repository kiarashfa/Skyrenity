<script lang="ts">
  import type { StationLine } from '../app/simulator.ts';

  let {
    lines,
    ontune,
    onclose,
  }: {
    lines: StationLine[];
    /** Tunes NAV 1 to a line and sets its course. */
    ontune: (key: string) => void;
    onclose: () => void;
  } = $props();

  const groups = $derived([
    { name: 'Landing systems', lines: lines.filter((l) => l.landing) },
    { name: 'VOR stations', lines: lines.filter((l) => !l.landing) },
  ]);
</script>

<section class="stations" aria-label="Stations nearby">
  <h2>Stations nearby</h2>
  <p>A click tunes NAV 1 and sets its course.</p>
  {#each groups as g (g.name)}
    {#if g.lines.length}
      <h3>{g.name}</h3>
      <ul>
        {#each g.lines as l (l.key)}
          <li>
            <button aria-pressed={l.tuned} onclick={() => ontune(l.key)}>
              <b>{l.name}</b>
              <span>{l.mhz}</span>
              <span>{l.course.toString().padStart(3, '0')}°</span>
              <span>{l.nm.toFixed(l.nm < 10 ? 1 : 0)} nm</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
  <p>Data: FAA. For simulation only, not for real navigation.</p>
  <button class="close" onclick={onclose}>Close (6)</button>
</section>

<style>
  .stations {
    position: absolute;
    top: 3.6rem;
    right: 1rem;
    width: min(25rem, 100% - 2rem);
    max-height: calc(100% - 8rem);
    overflow: auto;
    padding: 0.7rem 0.9rem 0.8rem;
    border-radius: 0.4rem;
    background: #0a0c10d9;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
  }
  h3 {
    margin: 0.6rem 0 0.2rem;
    font-size: 0.92rem;
    font-weight: 600;
  }
  p {
    margin: 0.2rem 0 0.5rem;
    color: var(--quiet);
    font-size: 0.88rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    border-top: 1px solid var(--line);
  }
  li button {
    display: grid;
    grid-template-columns: 1fr 3.4rem 2.6rem 3.6rem;
    gap: 0.6rem;
    width: 100%;
    padding: 0.28rem 0.3rem;
    text-align: left;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  li button:hover b {
    text-decoration: underline;
  }
  li b {
    font-weight: 600;
  }
  li span {
    color: var(--quiet);
    text-align: right;
  }
  li button[aria-pressed='true'] {
    background: #ffffff1f;
  }
  li button[aria-pressed='true'] span {
    color: inherit;
  }
  .close {
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
</style>
