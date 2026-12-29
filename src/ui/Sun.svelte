<script lang="ts">
  import { HOURS } from '../data/hours.ts';

  interface Props {
    hour: number;
    onpick: (hour: number) => void;
  }
  let { hour, onpick }: Props = $props();

  const [W, H, FLOOR] = [532, 78, 60];
  const step = W / HOURS.length;
  /** The day without "Now", which is no place on it. */
  const day = HOURS.slice(0, -1).map((h, i) => ({
    ...h,
    x: (i + 0.5) * step,
    y: FLOOR - h.up * 48,
  }));
  const points = [{ x: 0, y: FLOOR + 5 }, ...day, { x: step * day.length, y: FLOOR + 11 }];
  const arc = points
    .slice(1)
    .map((p, k) => {
      const a = points[k]!;
      const m = (a.x + p.x) / 2;
      return `C${m} ${a.y} ${m} ${p.y} ${p.x} ${p.y}`;
    })
    .join('');
  const sun = $derived(day.find((h) => h.id === hour));
</script>

<div class="day" role="group" aria-label="Time of day">
  <svg viewBox="0 0 {W} {H}" aria-hidden="true">
    <path d="M0 {FLOOR}H{step * day.length}" stroke="#fff8ec45" />
    <path d="M0 {points[0]!.y}{arc}" fill="none" stroke="#fff8ec9c" stroke-width="1.4" />
    {#if sun}
      <circle cx={sun.x} cy={sun.y} r="8" fill={sun.up < 0 ? '#aebfe6' : '#ffcf87'} />
    {/if}
  </svg>
  <div class="hours">
    {#each HOURS as h (h.id)}
      <button type="button" class="item" aria-pressed={h.id === hour} onclick={() => onpick(h.id)}
        >{h.name}</button
      >
    {/each}
  </div>
</div>

<style>
  .day {
    width: 532px;
    max-width: 100%;
  }
  svg {
    display: block;
    width: 100%;
  }
  .hours {
    display: flex;
  }
  .hours button {
    display: block;
    flex: 1;
    min-width: 0;
    padding: 4px 0 5px;
    font-size: 15.5px;
    font-weight: 500;
    text-align: center;
  }
  @media (max-width: 720px) {
    svg {
      display: none;
    }
    .hours {
      flex-wrap: wrap;
    }
    .hours button {
      flex: 1 0 25%;
    }
  }
</style>
