<script lang="ts">
  import { type Spot, SPOTS } from '../app/flight-plan.ts';
  import type { Relief } from '../render/map/relief.ts';

  interface Props {
    from: string;
    to: string | null;
    /** The place that a list points at. */
    over: string | null;
    /** Words on the middle of the way. */
    way: { minutes: string; more: string } | null;
    onpick: (id: string) => void;
  }
  let { from, to, over, way, onpick }: Props = $props();

  const pins = $state<Record<string, HTMLElement>>({});
  let tag = $state<HTMLElement>();
  let named = $state.raw(new Set<string>());
  let next = 0;

  const weight = (s: Spot) =>
    (s.id === from || s.id === to || s.id === over ? 1e6 : 0) +
    (s.airport?.runways[0]?.lengthFt ?? 2600);

  /** Puts the places where the map shows them. Names give way to larger ones; none lies over another. */
  export function place(r: Relief, width: number, height: number): void {
    const now = performance.now();
    const at = SPOTS.map((s) => ({ s, ...r.project(r.at(s.lat, s.lon)) }));
    for (const { s, x, y } of at) {
      const e = pins[s.id];
      if (!e) continue;
      e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      const out = x < 8 || x > width - 8 || y < 8 || y > height - 8;
      e.style.visibility = out ? 'hidden' : 'visible';
      if (s.airport) {
        const { course } = s.airport.runways[0]!.ends[0]!;
        e.style.setProperty('--turn', `${(course - r.pose.turn).toFixed(0)}deg`);
      }
    }
    const top = tag && way ? r.top : null;
    if (tag) {
      tag.style.visibility = top ? 'visible' : 'hidden';
      if (top)
        tag.style.transform = `translate(${top.x.toFixed(1)}px,${(top.y - 14).toFixed(1)}px)`;
    }
    if (now < next) return;
    next = now + 250;
    const taken: [number, number, number, number][] = [];
    const seen = new Set<string>();
    for (const { s, x, y } of at.toSorted((a, b) => weight(b.s) - weight(a.s))) {
      const box = [x - 6, y - 14, x + s.name.length * 8 + 26, y + 14] as const;
      const free = !taken.some(
        (t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1],
      );
      if (!free && weight(s) < 1e6) continue;
      taken.push([...box]);
      seen.add(s.id);
    }
    if ([...seen].join() !== [...named].join()) named = seen;
  }
</script>

<!-- The lists beside the map hold the same places for keys and screen readers. -->
<div class="pins" aria-hidden="true">
  {#each SPOTS as s (s.id)}
    <button
      type="button"
      tabindex="-1"
      class={[
        'pin',
        !s.airport && 'air',
        named.has(s.id) && 'named',
        (s.id === from || s.id === to) && 'on',
        s.id === over && 'over',
      ]}
      bind:this={pins[s.id]}
      onclick={() => onpick(s.id)}><i></i><span>{s.name}</span></button
    >
  {/each}
  <p class="tag panel" bind:this={tag}><b>{way?.minutes}</b>{way?.more}</p>
</div>

<style>
  .pins {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .pin {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    white-space: nowrap;
    visibility: hidden;
    pointer-events: auto;
  }
  i {
    position: absolute;
    top: -13px;
    left: -13px;
    width: 26px;
    height: 26px;
  }
  i::before {
    position: absolute;
    top: 5px;
    left: 11.5px;
    width: 3px;
    height: 16px;
    background: var(--cream);
    box-shadow: 0 0 3px #000;
    content: '';
    rotate: var(--turn, 0deg);
  }
  .air i::before {
    top: 8px;
    left: 8px;
    width: 10px;
    height: 10px;
    border: 2px solid var(--cream);
    border-radius: 50%;
    background: none;
  }
  span {
    position: absolute;
    top: -13px;
    left: 13px;
    display: none;
    padding: 3px 7px 4px;
    border-radius: var(--r-item);
    font-size: 14.5px;
    font-weight: 500;
    line-height: 1.25;
    text-shadow:
      0 0 3px #000,
      0 1px 5px #000;
  }
  .named span,
  .pin:hover span {
    display: block;
  }
  .on {
    z-index: 1;
  }
  .on i::before {
    background: var(--amber);
  }
  .air.on i::before {
    border-color: var(--amber);
    background: none;
  }
  .on span {
    background: var(--cream);
    color: var(--on-cream);
    text-shadow: none;
  }
  .over span,
  .pin:hover span {
    z-index: 2;
    background: var(--amber);
    color: var(--on-amber);
    text-shadow: none;
  }
  .tag {
    position: absolute;
    top: 0;
    left: 0;
    padding: 6px 13px 7px;
    border-radius: var(--r-button);
    font-size: 15px;
    line-height: 1.3;
    text-align: center;
    white-space: nowrap;
    visibility: hidden;
    translate: -50% -100%;
  }
  .tag b {
    display: block;
    font-size: 18px;
    font-weight: 600;
  }
</style>
