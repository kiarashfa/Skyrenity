<script lang="ts">
  import { type Effects, effectsOf, type LookName, mostOf } from '../camera/effects.ts';
  import { prefersCalm, saveView, type ViewSettings } from '../camera/settings.ts';

  interface Props {
    view: ViewSettings;
    /** Something was picked or changed. */
    onpick?: (view: ViewSettings) => void;
    /** Names of the fields, so that two lists on a page stay apart. */
    name?: string;
  }
  let { view = $bindable(), onpick, name = 'look' }: Props = $props();

  const looks: { id: LookName; name: string; text: string }[] = [
    { id: 'natural', name: 'Natural', text: 'As the eye sees it' },
    { id: 'cinematic', name: 'Cinematic', text: 'Deeper colors, more glow, a touch of film' },
  ];
  const rows: { key: keyof Effects; name: string; text: string }[] = [
    { key: 'blur', name: 'Motion blur', text: '100% is the shutter of a film camera' },
    { key: 'corners', name: 'Dark corners', text: 'Draws the eye to the middle' },
    { key: 'glow', name: 'Glow', text: 'Shine around bright lights' },
    { key: 'grain', name: 'Film grain', text: 'Fine moving dust' },
    { key: 'flare', name: 'Lens flare', text: 'When the sun is in the picture' },
    { key: 'fringes', name: 'Color fringes', text: 'Red and blue edges near the corners' },
    { key: 'sharp', name: 'Sharpness', text: '' },
    { key: 'shake', name: 'Camera shake', text: 'Outside view, with the air and the wheels' },
  ];

  // The page is also built where there is no window to ask.
  const calm = typeof window !== 'undefined' && prefersCalm();
  const now = $derived(effectsOf(view.look, view.effects, calm));
  const changed = $derived(Object.keys(view.effects[view.look]).length > 0);

  function tell(next: ViewSettings) {
    view = next;
    saveView($state.snapshot(view));
    onpick?.($state.snapshot(view));
  }
  function set(key: keyof Effects, value: number) {
    const own = { ...view.effects[view.look], [key]: value };
    tell({ ...view, effects: { ...view.effects, [view.look]: own } });
  }
</script>

<fieldset>
  <legend>Look of the picture</legend>
  <div class="looks">
    {#each looks as l (l.id)}
      <label>
        <input
          type="radio"
          {name}
          value={l.id}
          checked={view.look === l.id}
          onchange={() => tell({ ...view, look: l.id })}
        />
        <span><b>{l.name}</b><small>{l.text}</small></span>
      </label>
    {/each}
  </div>
  <details>
    <summary>Camera effects{changed ? ' (your own)' : ''}</summary>
    {#each rows as r (r.key)}
      <label class="slider" title={r.text}>
        <span>{r.name}</span>
        <input
          type="range"
          min="0"
          max={mostOf(r.key)}
          step="0.05"
          value={now[r.key]}
          aria-valuetext={`${Math.round(now[r.key] * 100)}%`}
          oninput={(e) => set(r.key, Number(e.currentTarget.value))}
        />
        <output>{now[r.key] > 0 ? `${Math.round(now[r.key] * 100)}%` : 'off'}</output>
      </label>
    {/each}
    <label class="check">
      <input
        type="checkbox"
        checked={now.bars > 0}
        onchange={(e) => set('bars', e.currentTarget.checked ? 1 : 0)}
      />
      Black bars, as in the cinema
    </label>
    <button
      type="button"
      disabled={!changed}
      onclick={() => tell({ ...view, effects: { ...view.effects, [view.look]: {} } })}
    >
      Reset to {looks.find((l) => l.id === view.look)?.name}
    </button>
  </details>
</fieldset>

<style>
  fieldset {
    margin: 1.25rem 0;
  }
  legend {
    margin-bottom: 0.4rem;
    color: var(--quiet);
  }
  input {
    accent-color: var(--accent);
  }
  .looks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
    column-gap: 1.5rem;
  }
  .looks label {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    padding: 0.45rem 0;
    border-top: 1px solid var(--line);
  }
  small {
    display: block;
    color: var(--quiet);
  }
  summary {
    padding: 0.4rem 0;
    cursor: pointer;
  }
  .slider {
    display: grid;
    grid-template-columns: 8rem 1fr 3.5rem;
    gap: 0.75rem;
    align-items: center;
    padding: 0.2rem 0;
  }
  .slider input {
    width: 100%;
    min-width: 0;
  }
  output {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .check {
    display: block;
    padding: 0.3rem 0;
  }
  button {
    margin-top: 0.4rem;
    padding: 0.35rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: 0.3rem;
    cursor: pointer;
  }
  button:disabled {
    color: var(--quiet);
    cursor: default;
  }
</style>
