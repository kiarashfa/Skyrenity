<script lang="ts">
  import { nice } from '../app/flight-plan.ts';
  import {
    type Band,
    climbsFirst,
    crossed,
    HEIGHTS,
    type Profile,
    type RouteLeg,
    type Slice,
    SPACE_INK,
    tooLow,
    type Totals,
  } from '../app/route.ts';

  interface Props {
    profile: Profile;
    legs: RouteLeg[];
    totals: Totals;
    bands: Band[];
    /** Height of the flight, ft, and whether the pilot has chosen it. */
    cruise: number;
    chosen: boolean;
    /** Another height, or null for the one that fits. */
    onheight: (ft: number | null) => void;
    /** The mouse points at a place on the way. */
    onat: (s: Slice | null) => void;
  }
  let { profile, legs, totals, bands, cruise, chosen, onheight, onat }: Props = $props();

  // The picture in its own units; it fills the width of its panel.
  const [W, H, LEFT, TOP, LOW] = [1000, 150, 0, 6, 128];
  const most = $derived(
    Math.max(
      3000,
      cruise * 1.35,
      profile.slices[0]!.flownFt * 1.15,
      ...profile.slices.map((s) => s.groundFt * 1.15),
    ),
  );
  const x = (nm: number) => LEFT + (nm / Math.max(0.1, profile.nm)) * (W - LEFT);
  const y = (ft: number) => LOW - (Math.min(ft, most) / most) * (LOW - TOP);
  const line = (f: (s: Slice) => number) =>
    profile.slices.map((s) => `${x(s.nm).toFixed(1)} ${y(f(s)).toFixed(1)}`).join('L');
  const land = $derived(`M0 ${LOW}L${line((s) => s.groundFt)}L${W} ${LOW}Z`);
  const flown = $derived(`M${line((s) => s.flownFt)}`);
  const low = $derived(
    profile.slices
      .map((s) => `${s.low ? 'L' : 'M'}${x(s.nm).toFixed(1)} ${y(s.flownFt).toFixed(1)}`)
      .join(''),
  );
  const names = $derived(
    crossed(bands).map(({ name, kind }) =>
      kind === 'R' ? `${name} (restricted)` : `${name} class ${kind}`,
    ),
  );
  const three = (deg: number) => String(Math.round(deg) % 360 || 360).padStart(3, '0');

  let picture = $state<SVGSVGElement>();
  let at = $state.raw<Slice | null>(null);
  let held = $state(false);
  function point(e: PointerEvent) {
    const r = picture!.getBoundingClientRect();
    const nm = ((e.clientX - r.left) / r.width) * profile.nm;
    at = profile.slices.reduce((a, b) => (Math.abs(b.nm - nm) < Math.abs(a.nm - nm) ? b : a));
    onat(at);
    if (!held) return;
    const up = (LOW - ((e.clientY - r.top) / r.height) * H) / (LOW - TOP);
    const { least, most: top, step } = HEIGHTS;
    const ft = Math.max(least, Math.min(top, Math.round((up * most) / step) * step));
    if (ft !== cruise) onheight(ft);
  }
  function leave() {
    at = null;
    onat(null);
  }
</script>

<section class="profile panel" aria-label="Height of the flight">
  <header>
    <p>
      <b>{totals.nm.toFixed(0)}</b> nautical miles <b>{totals.minutes}</b> minutes
      <b>{totals.gallons.toFixed(1)}</b> gallons
    </p>
    <label>
      Height
      <input
        type="range"
        min={HEIGHTS.least}
        max={HEIGHTS.most}
        step={HEIGHTS.step}
        value={cruise}
        aria-valuetext={`${nice(cruise)} feet`}
        style:--part={`${((cruise - HEIGHTS.least) / (HEIGHTS.most - HEIGHTS.least)) * 100}%`}
        oninput={(e) => onheight(Number(e.currentTarget.value))}
      />
      <output>{nice(cruise)} ft</output>
    </label>
    <button type="button" class="plain" disabled={!chosen} onclick={() => onheight(null)}>
      Best height
    </button>
  </header>
  <!-- The slider above does the same for keys and screen readers. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="picture"
    onpointerdown={(e) => {
      held = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      point(e);
    }}
    onpointerup={() => (held = false)}
    onpointermove={point}
    onpointerleave={leave}
  >
    <svg bind:this={picture} viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
      {#each bands as b, k (k)}
        <rect
          x={x(b.from)}
          y={y(b.space.highFt)}
          width={Math.max(1, x(b.to) - x(b.from))}
          height={Math.max(0, y(b.space.lowFt) - y(b.space.highFt))}
          fill={SPACE_INK[b.space.kind]}
          stroke={SPACE_INK[b.space.kind]}
          fill-opacity={b.through ? 0.3 : 0.12}
          stroke-opacity={b.through ? 0.9 : 0.35}
        />
      {/each}
      <path d={land} class="land" />
      {#each profile.marks.slice(1, -1) as m (m.nm)}
        <path d="M{x(m.nm)} {TOP}V{LOW}" class="mark" />
      {/each}
      <path d={flown} class="flown" />
      <path d={low} class="low" />
      {#if at}<path d="M{x(at.nm)} {y(at.flownFt)}V{y(at.groundFt)}" class="over" />{/if}
    </svg>
    {#each legs as l, k (k)}
      {@const from = x(profile.marks[k]!.nm) / W}
      {@const wide = l.nm / Math.max(0.1, profile.nm)}
      {#if wide > 0.12}
        <span class="leg" style:left={`${(from + wide / 2) * 100}%`}>
          {three(l.heading)}°, {Math.round(l.kt)} kt
        </span>
      {/if}
    {/each}
    {#if at}
      <p
        class={['tip', at.nm > profile.nm / 2 && 'left']}
        style:left={`${(x(at.nm) / W) * 100}%`}
        style:top={`${(y(at.flownFt) / H) * 100}%`}
      >
        <b>{nice(Math.round(at.flownFt / 100) * 100)} ft</b>
        {nice(Math.round((at.flownFt - at.groundFt) / 100) * 100)} over the ground
      </p>
    {/if}
  </div>
  <p class="words" role="status">
    {#if tooLow(profile)}
      <span class="warn">
        {climbsFirst(profile)
          ? 'The hills come early: climb above the airport first, then set off.'
          : 'Too close to the ground where the line is red.'}
      </span>
    {:else if names.length}
      Leads through {names.slice(0, 3).join(', ')}{names.length > 3 ? ' and more' : ''}. A real
      pilot would call the controllers first.
    {:else}
      Clear of the ground and of all controlled airspace.
    {/if}
  </p>
</section>

<style>
  .profile {
    position: absolute;
    right: 40px;
    bottom: 40px;
    left: 508px;
    z-index: 2;
    padding: 12px 18px 11px;
  }
  header {
    display: flex;
    gap: 20px;
    align-items: center;
    margin-bottom: 8px;
    white-space: nowrap;
  }
  header p {
    flex: 1;
    font-size: 15.5px;
    color: var(--soft);
  }
  header b {
    margin-left: 9px;
    font-size: 19px;
    font-weight: 600;
    color: var(--cream);
  }
  header p b:first-child {
    margin-left: 0;
  }
  label {
    display: flex;
    gap: 11px;
    align-items: center;
    font-size: 15.5px;
  }
  output {
    min-width: 62px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  input {
    width: 150px;
    height: 22px;
    appearance: none;
    background:
      linear-gradient(var(--cream), var(--cream)) left / var(--part) 4px no-repeat,
      linear-gradient(#fff8ec45, #fff8ec45) left / 100% 4px no-repeat;
    cursor: pointer;
  }
  input::-webkit-slider-thumb {
    width: 12px;
    height: 18px;
    border-radius: 4px;
    background: var(--cream);
    appearance: none;
  }
  input::-moz-range-thumb {
    width: 12px;
    height: 18px;
    border: 0;
    border-radius: 4px;
    background: var(--cream);
  }
  .picture {
    position: relative;
    height: 132px;
    cursor: ns-resize;
    touch-action: none;
  }
  svg {
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  path,
  rect {
    vector-effect: non-scaling-stroke;
  }
  .land {
    fill: #8a7a5c;
  }
  .flown,
  .low {
    fill: none;
    stroke: var(--amber);
    stroke-width: 3;
    stroke-linejoin: round;
  }
  .low {
    stroke: #ff6a4d;
    stroke-width: 5;
  }
  .mark {
    stroke: var(--cream);
    stroke-dasharray: 3 4;
    opacity: 0.6;
  }
  .over {
    stroke: var(--cream);
    stroke-width: 1.5;
  }
  .leg {
    position: absolute;
    bottom: 0;
    font-size: 13.5px;
    line-height: 1.2;
    white-space: nowrap;
    translate: -50% 0;
    pointer-events: none;
  }
  .tip {
    position: absolute;
    padding: 4px 9px 5px;
    margin-left: 10px;
    border-radius: var(--r-item);
    background: var(--cream);
    color: var(--on-cream);
    font-size: 14px;
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
    translate: 0 -50%;
  }
  .tip.left {
    margin-left: -10px;
    translate: -100% -50%;
  }
  .tip b {
    font-weight: 600;
  }
  .words {
    margin-top: 5px;
    font-size: 15px;
    color: var(--soft);
  }
  .warn {
    color: #ffa38c;
  }
  @media (max-width: 1080px) {
    .profile {
      bottom: 122px;
      left: 40px;
    }
  }
  @media (max-width: 720px) {
    .profile {
      right: 14px;
      bottom: 92px;
      left: 14px;
      padding: 9px 12px;
    }
    header {
      flex-wrap: wrap;
      gap: 4px 12px;
    }
    header .plain {
      display: none;
    }
    .picture {
      height: 84px;
    }
  }
</style>
