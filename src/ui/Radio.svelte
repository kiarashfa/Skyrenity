<script lang="ts">
  import type { RadioView } from '../app/radio.ts';
  import type { EarState } from '../audio/listening/listener.ts';

  interface Props {
    radio: RadioView;
    /** Talking with a microphone. */
    talk: EarState;
    hands: 'keys' | 'xbox' | 'playstation' | string;
    /** The checklist is open at the left; the radio stands beside it. */
    beside: boolean;
    ontoggle: () => void;
    onsay: (k: number) => void;
    /** Free words; true if they were understood. */
    ontype: (text: string) => boolean;
    /** The button for talking is held or let go. */
    ontalk: (on: boolean) => void;
  }
  let { radio: r, talk, hands, beside, ontoggle, onsay, ontype, ontalk }: Props = $props();

  let text = $state('');
  let line = $state<HTMLInputElement>();
  function send(e: SubmitEvent) {
    e.preventDefault();
    // Enter without words closes the list.
    if (!text.trim()) return ontoggle();
    if (ontype(text)) text = '';
    // New words replace those that nobody understood.
    else line?.select();
  }

  const pad = $derived(hands !== 'keys');
  const count = $derived(r.calls.length);
</script>

<section class={['radio', beside && 'beside', r.open && 'open']} aria-label="Radio">
  <button
    type="button"
    class={['bar', r.asked && 'asked']}
    aria-expanded={r.open}
    onclick={(e) => {
      e.currentTarget.blur();
      ontoggle();
    }}
  >
    <b>{r.mhz}</b>
    <span>{r.name ?? 'Nobody here'}</span>
    {#if talk === 'open'}<em>Listening</em>{:else if talk === 'thinking'}<em>One moment</em
      >{:else if r.asked}<em>Read back</em>{:else if !r.open}<kbd
        >{pad ? 'Left button' : 'Enter'}</kbd
      >{/if}
    {#if r.hint && !r.open}<em class="hint">{r.hint}</em>{/if}
  </button>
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
            {#if c.mhz !== r.mhz}<span class="to">{c.mhz}</span>{/if}
          </button>
        {/each}
      {:else}
        <p>{r.hint ?? 'Nothing to say right now'}</p>
      {/if}
      {#if !pad}
        <form onsubmit={send}>
          <kbd>Enter</kbd>
          <input
            type="text"
            aria-label="Say it in your own words"
            placeholder={r.asked
              ? 'Or read back in your own words'
              : 'Or type it in your own words'}
            maxlength="160"
            autocomplete="off"
            spellcheck="false"
            enterkeyhint="send"
            bind:value={text}
            bind:this={line}
            onkeydown={(e) => {
              if (e.key === 'Escape') ontoggle();
            }}
          />
        </form>
      {/if}
      {#if r.note}<p class="note" role="status">{r.note}</p>{/if}
    </div>
  {/if}
  {#if talk === 'ready' || talk === 'open' || talk === 'thinking'}
    <button
      type="button"
      class={['talk', talk === 'open' && 'on']}
      aria-pressed={talk === 'open'}
      onpointerdown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        ontalk(true);
      }}
      onpointerup={(e) => {
        e.currentTarget.blur();
        ontalk(false);
      }}
      onpointercancel={() => ontalk(false)}
    >
      <kbd>Y</kbd> Hold to talk
    </button>
  {/if}
</section>

<style>
  /* At the left below the goal of the flight. All sizes follow the size of its text. */
  .radio {
    position: absolute;
    z-index: 2;
    top: 102px;
    left: 40px;
    display: grid;
    gap: 0.42em;
    width: 21.5em;
    max-width: calc(100% - 28px);
    font-size: 0.8em;
    pointer-events: none;
  }
  .beside {
    top: 148px;
    left: calc(24rem + 28px);
  }
  .radio button {
    pointer-events: auto;
  }
  .bar,
  .calls {
    border-radius: 0.8em;
    background: var(--panel);
    backdrop-filter: blur(14px) saturate(1.25);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.55em;
    align-items: baseline;
    padding: 0.45em 0.85em 0.6em;
    text-align: left;
  }
  .bar b {
    color: var(--amber);
    font-size: 1.6em;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.1;
  }
  .bar span {
    flex: 1;
    white-space: nowrap;
    color: var(--soft);
  }
  .bar em {
    color: var(--amber);
    font-style: normal;
    font-weight: 600;
  }
  .bar .hint {
    flex-basis: 100%;
  }
  .bar:hover {
    background: rgb(24 37 42 / 0.86);
  }
  kbd {
    min-width: 1.6em;
    padding: 0 0.4em 0.06em;
    border-radius: 0.35em;
    background: var(--field);
    font: inherit;
    font-size: 0.88em;
    text-align: center;
  }

  /* Others speak from the left, the player from the right. */
  .heard {
    display: grid;
    gap: 0.36em;
  }
  .heard li {
    justify-self: start;
    max-width: 20em;
    padding: 0.4em 0.8em 0.55em;
    border-radius: 0.25em 0.8em 0.8em;
    background: rgb(11 17 20 / 0.66);
    line-height: 1.35;
    text-wrap: pretty;
  }
  .heard .own {
    justify-self: end;
    border-radius: 0.8em 0.25em 0.8em 0.8em;
    background: rgb(20 46 38 / 0.76);
  }
  .heard b {
    display: block;
    color: var(--amber);
    font-size: 0.9em;
    font-weight: 600;
    line-height: 1.2;
  }
  .heard .own b {
    color: var(--good);
  }
  .heard li:not(:last-child, .now) span {
    opacity: 0.7;
  }

  .calls {
    display: grid;
    gap: 1px;
    padding: 0.4em;
  }
  .calls p {
    padding: 0.35em 0.6em;
    color: var(--soft);
  }
  .calls .note {
    color: var(--amber);
  }
  .calls button,
  .calls form {
    display: flex;
    gap: 0.65em;
    align-items: baseline;
    padding: 0.35em 0.6em 0.5em;
    border-radius: 0.45em;
    text-align: left;
    pointer-events: auto;
  }
  .calls button:hover,
  .calls form:focus-within,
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
    font-variant-numeric: tabular-nums;
  }
  .calls input {
    flex: 1;
    min-width: 0;
    background: none;
    color: inherit;
    font: inherit;
    outline: none;
  }
  .calls input::placeholder {
    color: var(--soft);
    opacity: 1;
  }

  .talk {
    justify-self: start;
    padding: 0.3em 0.8em 0.45em;
    border-radius: 0.6em;
    background: var(--panel);
    color: var(--soft);
    touch-action: none;
  }
  .talk:hover {
    color: var(--cream);
  }
  .talk.on {
    background: var(--amber);
    color: #1c1508;
  }
  @media (max-width: 720px) {
    .radio {
      left: 14px;
    }
    .beside {
      top: auto;
      bottom: 40px;
    }
  }
</style>
