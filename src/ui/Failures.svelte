<script lang="ts">
  import type { FailureView } from '../app/trouble.ts';
  import { FAILURE_RATES, type FailureRate } from '../data/aircraft/cessna-177b-failures.ts';
  import type { FailureName } from '../sim/systems/failures.ts';

  let {
    view,
    onrate,
    onset,
    onshow,
    onrepair,
    onclose,
  }: {
    view: FailureView;
    /** How often something breaks by chance. */
    onrate: (rate: FailureRate) => void;
    onset: (name: FailureName, on: boolean) => void;
    /** Shows what has come by chance. */
    onshow: () => void;
    onrepair: () => void;
    onclose: () => void;
  } = $props();
</script>

<section class="failures" aria-label="Failures">
  <h2>Failures</h2>
  <label class="rate">
    By chance
    <select value={view.rate} onchange={(e) => onrate(e.currentTarget.value as FailureRate)}>
      {#each FAILURE_RATES as r (r.id)}
        <option value={r.id}>{r.name}</option>
      {/each}
    </select>
  </label>
  {#if view.secret}
    <p>
      What breaks by chance is not marked here.
      <button class="plain" onclick={onshow}>Show it</button>
    </p>
  {:else}
    <p>A click breaks something, another one repairs it.</p>
  {/if}
  {#each view.groups as g (g.name)}
    <h3>{g.name}</h3>
    <ul>
      {#each g.items as f (f.id)}
        <li>
          <button aria-pressed={f.on} onclick={() => onset(f.id, !f.on)}>
            <b>{f.name}</b>
            <span>{f.sign}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/each}
  <div class="row">
    <button class="box" onclick={onrepair}>Repair everything</button>
    <button class="box" onclick={onclose}>Close (8)</button>
  </div>
</section>

<style>
  .failures {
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
    margin: 0 0 0.4rem;
    font-size: 1.05rem;
    font-weight: 600;
  }
  h3 {
    margin: 0.6rem 0 0.2rem;
    font-size: 0.92rem;
    font-weight: 600;
  }
  p {
    margin: 0.4rem 0;
    color: var(--quiet);
    font-size: 0.88rem;
  }
  .rate {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    justify-content: space-between;
  }
  select {
    padding: 0.2rem 0.4rem;
    border: 1px solid var(--line);
    border-radius: 0.25rem;
    background: var(--ground);
    color: inherit;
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
    width: 100%;
    padding: 0.28rem 0.4rem;
    border-left: 3px solid transparent;
    text-align: left;
    cursor: pointer;
  }
  li button:hover b {
    text-decoration: underline;
  }
  li b {
    display: block;
    font-weight: 600;
  }
  li span {
    color: var(--quiet);
    font-size: 0.86rem;
  }
  li button[aria-pressed='true'] {
    border-color: #ffc46b;
    background: #ffc46b26;
  }
  li button[aria-pressed='true'] span {
    color: inherit;
  }
  .plain {
    text-decoration: underline;
    cursor: pointer;
  }
  .row {
    display: flex;
    gap: 0.6rem;
    margin-top: 0.7rem;
  }
  .box {
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
</style>
