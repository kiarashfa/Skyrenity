<script lang="ts">
  import { LENSES, type PhotoState } from '../app/photo.ts';
  import { type Effects, mostOf } from '../camera/effects.ts';
  import { SKY_LIST } from '../data/skies.ts';
  import Pick from './parts/Pick.svelte';
  import Slide from './parts/Slide.svelte';
  import Sun from './Sun.svelte';

  interface Props {
    photo: PhotoState & { meters: number };
    hour: number;
    sky: string;
    look: 'natural' | 'cinematic';
    /** What lens and film add to this picture. */
    effects: Effects;
    /** Words that can be written into the picture. */
    caption: string;
    busy: boolean;
    onset: (change: Partial<PhotoState>) => void;
    onhour: (hour: number) => void;
    onsky: (id: string) => void;
    onlook: (look: 'natural' | 'cinematic') => void;
    oneffect: (name: keyof Effects, value: number) => void;
    onsave: (caption: string) => void;
    ondone: () => void;
  }
  let p: Props = $props();

  const words = $state({ on: false, text: '' });
  $effect.pre(() => {
    words.text ||= p.caption;
  });
  let hidden = $state(false);
  // Motion blur and shake are missing: nothing moves in a photograph.
  const EFFECTS: { id: keyof Effects; name: string; tip: string }[] = [
    { id: 'corners', name: 'Dark corners', tip: 'Draws the eye to the middle' },
    { id: 'grain', name: 'Film grain', tip: 'Fine dust of the film' },
    { id: 'glow', name: 'Glow', tip: 'Shine around bright lights' },
    { id: 'flare', name: 'Lens flare', tip: 'When the sun is in the picture' },
    { id: 'fringes', name: 'Color fringes', tip: 'Red and blue edges near the corners' },
    { id: 'sharp', name: 'Sharpness', tip: 'How crisp fine detail is drawn' },
  ];

  // Lens and focus move in even steps for the eye, which are not even in numbers.
  const log = (v: number, a: number, b: number) => Math.log(v / a) / Math.log(b / a);
  const exp = (k: number, a: number, b: number) => a * (b / a) ** k;
  const [NEAR, FAR] = [2, 20_000];
  const way = (m: number) =>
    m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m < 10 ? m.toFixed(1) : m.toFixed(0)} m`;

  function keys(e: KeyboardEvent) {
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyH') hidden = !hidden;
    if (e.code === 'Enter' && !(e.target as Element).closest?.('button, select')) {
      p.onsave(words.on ? words.text : '');
    }
  }
</script>

<svelte:window onkeydown={keys} />

{#if !hidden}
  <section class="set-up panel scrolls" aria-label="Take a picture">
    <h2>Take a picture</h2>
    <Slide
      name="Lens"
      step={0.01}
      value={log(p.photo.lens, LENSES.short, LENSES.long)}
      show={(k) => `${Math.round(exp(k, LENSES.short, LENSES.long))} mm`}
      onslide={(k) => p.onset({ lens: exp(k, LENSES.short, LENSES.long) })}
    />
    <Slide
      name="Blur"
      tip="How wide the lens is open"
      value={p.photo.blur}
      onslide={(blur) => p.onset({ blur })}
    />
    {#if p.photo.blur > 0}
      <Pick
        name="Sharp"
        value={p.photo.focus === null}
        options={[
          { id: true, name: 'The aircraft' },
          { id: false, name: 'By hand' },
        ]}
        onpick={(craft) => p.onset({ focus: craft ? null : p.photo.meters })}
      />
      {#if p.photo.focus !== null}
        <Slide
          name="Distance"
          step={0.005}
          value={log(p.photo.focus, NEAR, FAR)}
          show={(k) => way(exp(k, NEAR, FAR))}
          onslide={(k) => p.onset({ focus: exp(k, NEAR, FAR) })}
        />
      {/if}
    {/if}
    <Slide
      name="Light"
      tip="Stops brighter or darker"
      min={-3}
      max={3}
      step={0.1}
      value={p.photo.push}
      show={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`}
      onslide={(push) => p.onset({ push })}
    />
    <Slide
      name="Lean"
      min={-45}
      max={45}
      step={1}
      value={p.photo.roll}
      show={(v) => `${v}°`}
      onslide={(roll) => p.onset({ roll })}
    />
    <Pick
      name="Look"
      value={p.look}
      options={[
        { id: 'natural', name: 'Natural' },
        { id: 'cinematic', name: 'Cinematic' },
      ]}
      onpick={p.onlook}
    />
    {#each EFFECTS as e (e.id)}
      <Slide
        name={e.name}
        tip={e.tip}
        max={mostOf(e.id)}
        value={p.effects[e.id]}
        onslide={(v) => p.oneffect(e.id, v)}
      />
    {/each}
    <Pick
      name="Sky"
      value={p.sky}
      options={SKY_LIST.map(({ id, name }) => ({ id: id as string, name: name as string }))}
      onpick={p.onsky}
    />
    <Pick
      name="Caption"
      value={words.on}
      options={[
        { id: true, name: 'On' },
        { id: false, name: 'Off' },
      ]}
      onpick={(on) => (words.on = on)}
    />
    {#if words.on}
      <input
        class="words"
        type="text"
        maxlength="90"
        aria-label="Words in the picture"
        bind:value={words.text}
      />
    {/if}
    <div class="acts">
      <button
        type="button"
        class="go"
        data-first
        disabled={p.busy}
        onclick={() => p.onsave(words.on ? words.text : '')}
      >
        {p.busy ? 'Drawing' : 'Save'}
      </button>
      <button type="button" class="plain" onclick={p.ondone}>Done</button>
    </div>
  </section>
  <div class="hours panel"><Sun hour={p.hour} onpick={p.onhour} /></div>
  <p class="help">
    <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move, <kbd>Q</kbd><kbd>E</kbd> down and up,
    <kbd>Shift</kbd> faster, drag to look, wheel for the lens, <kbd>H</kbd> hides this
  </p>
{/if}

<style>
  .set-up {
    position: absolute;
    top: 40px;
    right: 40px;
    width: 384px;
    max-width: calc(100% - 28px);
    max-height: calc(100% - 210px);
    padding: 17px 14px 16px;
  }
  h2 {
    margin: 0 11px 9px;
  }
  .words {
    width: calc(100% - 22px);
    height: 38px;
    padding: 0 10px;
    margin: 4px 11px;
    border: 0;
    border-radius: var(--r-item);
    background: var(--field);
    color: inherit;
    font: inherit;
  }
  .acts {
    display: flex;
    gap: 9px;
    margin: 12px 11px 0;
  }
  .go {
    padding: 7px 24px 9px;
    font-size: 17px;
  }
  .acts .plain {
    padding: 7px 16px 9px;
    font-size: 16px;
  }
  .hours {
    position: absolute;
    right: 40px;
    bottom: 40px;
    padding: 13px 18px 9px;
  }
  .help {
    position: absolute;
    bottom: 44px;
    left: 40px;
    max-width: 440px;
    font-size: 15px;
    line-height: 1.8;
    text-shadow: 0 1px 5px #0b1114c0;
  }
  kbd {
    padding: 0 6px 1px;
    border: 1px solid #fff8ec80;
    border-radius: 5px;
    margin-right: 3px;
    background: #0b111466;
    font: inherit;
    font-weight: 600;
  }
</style>
