<script lang="ts">
  import { type Effects, effectsOf, type LookName, mostOf } from '../camera/effects.ts';
  import { prefersCalm, saveView, type ViewSettings } from '../camera/settings.ts';
  import Pick from './parts/Pick.svelte';
  import Slide from './parts/Slide.svelte';

  interface Props {
    view: ViewSettings;
    /** Something was picked or changed. */
    onpick?: (view: ViewSettings) => void;
  }
  let { view = $bindable(), onpick }: Props = $props();

  const looks: { id: LookName; name: string }[] = [
    { id: 'natural', name: 'Natural' },
    { id: 'cinematic', name: 'Cinematic' },
  ];
  const rows: { key: keyof Effects; name: string; text: string }[] = [
    { key: 'blur', name: 'Motion blur', text: '100% is the shutter of a film camera' },
    { key: 'glow', name: 'Glow', text: 'Shine around bright lights' },
    { key: 'flare', name: 'Lens flare', text: 'When the sun is in the picture' },
    { key: 'corners', name: 'Dark corners', text: 'Draws the eye to the middle' },
    { key: 'grain', name: 'Film grain', text: 'Fine moving dust' },
    { key: 'fringes', name: 'Color fringes', text: 'Red and blue edges near the corners' },
    { key: 'sharp', name: 'Sharpness', text: 'How crisp fine detail is drawn' },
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

<Pick
  name="Look"
  tip="As the eye sees it, or deeper colors, more glow and a touch of film"
  value={view.look}
  options={looks}
  onpick={(look) => tell({ ...view, look })}
/>
{#each rows as r (r.key)}
  <Slide
    name={r.name}
    tip={r.text}
    max={mostOf(r.key)}
    value={now[r.key]}
    onslide={(v) => set(r.key, v)}
  />
{/each}
<Pick
  name="Black bars"
  tip="As in the cinema"
  value={now.bars > 0}
  options={[
    { id: true, name: 'On' },
    { id: false, name: 'Off' },
  ]}
  onpick={(on) => set('bars', on ? 1 : 0)}
/>
{#if changed}
  <button
    type="button"
    class="plain"
    onclick={() => tell({ ...view, effects: { ...view.effects, [view.look]: {} } })}
  >
    Reset to {looks.find((l) => l.id === view.look)?.name}
  </button>
{/if}

<style>
  .plain {
    margin: 9px 11px 0;
  }
</style>
