<script lang="ts">
  import type { RadioView } from '../app/radio.ts';

  interface Props {
    radio: RadioView;
    hands: 'keys' | 'xbox' | 'playstation' | string;
    /** Where it stands: in the middle below, at the left like messages, or as a unit at the right. */
    look?: 'dock' | 'side' | 'unit';
    ontoggle: () => void;
    onsay: (k: number) => void;
  }
  let { radio: r, hands, look = 'dock', ontoggle, onsay }: Props = $props();

  const pad = $derived(hands !== 'keys');
  const count = $derived(r.calls.length);
</script>

<section class={['radio', look, r.open && 'open']} aria-label="Radio">
  <ol class="heard" role="log" aria-label="Heard on the radio">
    {#each r.heard as h (h.id)}
      <li class={[h.own && 'own', h.now && 'now']}>
        <b>{h.who}</b>
        <span>{h.text}</span>
      </li>
    {/each}
  </ol>
  {#if r.open}
    <div class="calls panel" data-layer>
      {#if count}
        {#each r.calls as c, k (c.id)}
          <button
            type="button"
            class={[pad && k === r.at && 'at']}
            onclick={(e) => {
              e.currentTarget.blur();
              onsay(k);
            }}
          >
            <kbd>{k + 1}</kbd>
            <span class="what">{c.label}</span>
            <span class="to">{c.name} <i>{c.mhz}</i></span>
          </button>
        {/each}
      {:else}
        <p>{r.hint ?? 'Nothing to say right now'}</p>
      {/if}
    </div>
  {/if}
  <button
    type="button"
    class={['bar', r.asked && 'asked']}
    aria-expanded={r.open}
    onclick={(e) => {
      e.currentTarget.blur();
      ontoggle();
    }}
  >
    <kbd>{pad ? 'Left button' : 'Enter'}</kbd>
    <b>{r.mhz}</b>
    <span>{r.name ?? 'Nobody here'}</span>
    {#if r.asked}<em>Read back</em>{:else if r.hint && !r.open}<em>{r.hint}</em>{/if}
  </button>
</section>

<style>
  .radio {
    position: absolute;
    z-index: 2;
    display: grid;
    gap: 7px;
    pointer-events: none;
  }
  .radio button {
    pointer-events: auto;
  }
  .dock {
    bottom: 26px;
    left: 50%;
    justify-items: center;
    width: min(660px, 100% - 28px);
    translate: -50% 0;
  }
  .heard {
    display: grid;
    gap: 4px;
  }
  .dock .heard {
    justify-items: center;
  }
  .heard li {
    padding: 4px 13px 6px;
    border-radius: var(--r-item);
    background: rgb(11 17 20 / 0.5);
    font-size: 17px;
    line-height: 1.35;
    text-wrap: pretty;
    opacity: 0.72;
    transition: opacity 0.3s;
  }
  .heard li:last-child,
  .heard .now {
    opacity: 1;
  }
  .heard b {
    margin-right: 7px;
    color: var(--amber);
    font-weight: 600;
  }
  .heard .own b {
    color: var(--good);
  }
  .calls {
    display: grid;
    gap: 2px;
    width: min(470px, 100%);
    padding: 7px;
  }
  .calls p {
    padding: 6px 10px;
    color: var(--soft);
  }
  .calls button {
    display: flex;
    gap: 11px;
    align-items: baseline;
    padding: 6px 11px 8px;
    border-radius: var(--r-item);
    text-align: left;
  }
  .calls button:hover,
  .calls .at {
    background: var(--field);
  }
  .calls .at {
    outline: 2px solid var(--amber);
  }
  .what {
    flex: 1;
    font-weight: 600;
  }
  .to {
    color: var(--soft);
    font-size: 14.5px;
  }
  .to i {
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }
  kbd {
    min-width: 22px;
    padding: 0 6px 1px;
    border-radius: 5px;
    background: var(--field);
    font: inherit;
    font-size: 13.5px;
    text-align: center;
  }
  .bar {
    display: flex;
    gap: 9px;
    align-items: baseline;
    padding: 3px 12px 5px;
    border-radius: var(--r-button);
    font-size: 15px;
    text-shadow: 0 1px 4px #0b1114c0;
  }
  .bar b {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .bar span {
    color: var(--soft);
  }
  .bar em {
    color: var(--amber);
    font-style: normal;
    font-weight: 600;
  }
  .bar:hover,
  .bar.asked,
  .open .bar {
    background: var(--panel);
  }

  /* Like messages: everything at the left, above the small map. */
  .side {
    bottom: 60px;
    left: 40px;
    justify-items: start;
    width: 380px;
  }
  .side .heard {
    justify-items: start;
  }
  .side .heard b {
    display: block;
    font-size: 14px;
    line-height: 1.2;
  }

  /* A radio of its own at the right, frequency first. */
  .unit {
    top: 116px;
    right: 40px;
    width: 350px;
    padding: 12px 14px 13px;
    border-radius: var(--r-panel);
    background: var(--panel);
    backdrop-filter: blur(14px) saturate(1.25);
  }
  .unit .bar {
    order: -1;
    flex-wrap: wrap;
    padding: 0;
    background: none;
  }
  .unit .bar b {
    order: -1;
    color: var(--amber);
    font-size: 27px;
    line-height: 1.1;
  }
  .unit .bar kbd {
    order: 3;
    margin-left: auto;
  }
  .unit .heard li {
    padding: 0;
    background: none;
    font-size: 15.5px;
  }
  .unit .calls {
    width: 100%;
    padding: 5px 0 0;
    border-top: 1px solid var(--hair);
    border-radius: 0;
    background: none;
    backdrop-filter: none;
  }
  .unit .to {
    display: none;
  }
  @media (max-width: 720px) {
    .side,
    .unit {
      right: 14px;
      left: 14px;
      width: auto;
    }
  }
</style>
