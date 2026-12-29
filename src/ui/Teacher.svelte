<script lang="ts">
  import type { HudState } from '../app/simulator.ts';
  import { LESSONS } from '../data/lessons.ts';
  import Keys from './parts/Keys.svelte';

  interface Props {
    lesson: NonNullable<HudState['lesson']>;
    hands: HudState['hands'];
    ongo: () => void;
    onstep: () => void;
    onagain: () => void;
    onflyon: () => void;
    /** To the school, with the next lesson open or with this one. */
    onschool: (next: boolean) => void;
  }
  let { lesson: l, hands, ongo, onstep, onagain, onflyon, onschool }: Props = $props();

  const at = $derived(LESSONS.findIndex((x) => x.id === l.id));
  const data = $derived(LESSONS[at]!);
  const next = $derived(LESSONS[at + 1]);

  const whole = (v: number) => (Math.round(v) || 0).toLocaleString('en-US');
  const signed = (v: number) => `${v > 0.5 ? '+' : ''}${whole(v)}`;
  const side = (v: number, unit: string) =>
    Math.abs(v) < 0.5 ? `0${unit}` : `${whole(Math.abs(v))}${unit} ${v < 0 ? 'left' : 'right'}`;
  const dots = (v: number, a: string, b: string) =>
    Math.abs(v) < 0.1 ? 'middle' : `${Math.abs(v * 5).toFixed(1)} dots ${v < 0 ? a : b}`;
  /** Names of the measures and how they are written. */
  const READ: Record<string, [name: string, say: (v: number) => string]> = {
    speedKt: ['Speed', (v) => `${whole(v)} kt`],
    groundKt: ['Speed', (v) => `${whole(v)} kt`],
    heightFt: [
      'Height',
      (v) => `${whole(v / 10) === '0' ? 0 : (Math.round(v / 10) * 10).toLocaleString('en-US')} ft`,
    ],
    'heightFt+': ['Height', (v) => `${signed(Math.round(v / 10) * 10)} ft`],
    aglFt: ['Above the ground', (v) => `${whole(v)} ft`],
    climbFpm: ['Climb', (v) => `${signed(Math.round(v / 20) * 20)} ft/min`],
    power: ['Power', (v) => `${whole(v)}%`],
    bankDeg: ['Bank', (v) => side(v, '°')],
    'turnDeg+': ['Turned', (v) => side(v, '°')],
    headingDeg: ['Heading', (v) => String(Math.round(v) % 360 || 360).padStart(3, '0')],
    flapsDeg: ['Flaps', (v) => `${whole(v)}°`],
    rpm: ['Propeller', (v) => `${(Math.round(v / 10) * 10).toLocaleString('en-US')} rpm`],
    intake: ['Pressure', (v) => `${v.toFixed(1)} in`],
    sideFt: ['From the line', (v) => side(v, ' ft')],
    pastFt: ['Along the runway', (v) => `${whole(Math.max(0, v))} ft`],
    pathFt: ['From the path', (v) => `${whole(Math.abs(v))} ft ${v < 0 ? 'low' : 'high'}`],
    courseOff: ['Nose', (v) => side(v, '°')],
    beamOff: ['Still to turn', (v) => side(-v, '°')],
    needle: ['Upright needle', (v) => dots(v, 'left', 'right')],
    glide: ['Level needle', (v) => dots(v, 'down', 'up')],
    dmeNm: ['Distance', (v) => `${v.toFixed(1)} nm`],
  };
</script>

{#if l.phase === 'passed'}
  <div class="end panel" role="dialog" aria-label="Lesson passed" data-layer>
    <p class="small">Lesson {at + 1}, passed</p>
    <h2>{data.name}</h2>
    <ul>
      {#each data.goals as g (g)}<li>{g}</li>{/each}
    </ul>
    <div class="acts">
      <button type="button" class="go" data-first onclick={() => onschool(true)}>
        {next ? `Next: ${next.name}` : 'Back to the school'}
      </button>
      <button type="button" class="plain" onclick={onflyon}>Fly on</button>
      <button type="button" class="plain" onclick={onagain}>Once more</button>
      {#if next}
        <button type="button" class="plain" onclick={() => onschool(false)}
          >Back to the school</button
        >
      {/if}
    </div>
  </div>
{:else}
  <section
    class={['teacher panel', l.phase]}
    aria-label={`Lesson: ${data.name}`}
    data-layer={l.phase === 'talk' || l.phase === 'missed' ? '' : undefined}
  >
    <p class="small">
      <span>{data.name}</span>
      <span class="steps" role="img" aria-label={`Step ${l.step + 1} of ${l.count}`}>
        {#each { length: l.count }, k}
          <i class={[k < l.step && 'done', k === l.step && 'now']}></i>
        {/each}
      </span>
    </p>
    <div role="status">
      <p class="say"><Keys text={l.phase === 'missed' ? l.more! : l.say} {hands} /></p>
      {#if l.more && l.phase !== 'missed'}
        <p class={['more', l.warn && 'warn']}><Keys text={l.more} {hands} /></p>
      {/if}
    </div>
    {#if l.phase === 'fly' && l.read.length}
      <p class="read" aria-hidden="true">
        {#each l.read as r (r.name)}
          {@const [name, say] = READ[r.name] ?? [r.name, whole]}
          <span class={[r.good && 'good']}>{name} <b>{say(r.value)}</b></span>
        {/each}
      </p>
    {/if}
    {#if l.phase === 'fly' && l.share > 0.02 && l.share < 1}
      <div class="bar" aria-hidden="true"><i style:width={`${l.share * 100}%`}></i></div>
    {/if}
    {#if l.phase === 'talk'}
      <button type="button" class="go" data-first onclick={ongo}>Go on</button>
    {:else if l.phase === 'missed'}
      <button type="button" class="go" data-first onclick={onstep}>Try again</button>
    {/if}
  </section>
{/if}

<style>
  .teacher {
    position: absolute;
    top: 40px;
    left: 40px;
    z-index: 2;
    width: 384px;
    max-width: calc(100% - 28px);
    padding: 14px 20px 17px;
  }
  .small {
    display: flex;
    justify-content: space-between;
    align-items: center;
    color: var(--soft);
    font-size: 14.5px;
  }
  .steps {
    display: flex;
    gap: 4px;
  }
  .steps i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #fff8ec40;
  }
  .steps .done {
    background: var(--good);
  }
  .steps .now {
    background: var(--amber);
  }
  .say {
    margin-top: 5px;
    font-size: 18.5px;
    line-height: 1.42;
    text-wrap: pretty;
  }
  .good .say {
    color: var(--good);
    font-weight: 600;
  }
  .more {
    padding-left: 11px;
    border-left: 2px solid var(--hair);
    margin-top: 9px;
    font-size: 16.5px;
    line-height: 1.4;
  }
  .more.warn {
    border-color: var(--amber);
    color: var(--amber);
  }
  .read {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    margin-top: 10px;
    font-size: 15.5px;
    font-variant-numeric: tabular-nums;
  }
  .read b {
    font-weight: 600;
  }
  .read .good b {
    color: var(--good);
  }
  .bar {
    height: 3px;
    border-radius: 2px;
    margin-top: 11px;
    background: var(--hair);
  }
  .bar i {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--amber);
  }
  .teacher .go {
    padding: 7px 20px 9px;
    margin-top: 13px;
    font-size: 17px;
  }
  .end {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 4;
    width: min(520px, 100% - 28px);
    padding: 24px 28px 27px;
    translate: -50% -50%;
  }
  .end h2 {
    font-size: 30px;
  }
  ul {
    margin-top: 11px;
  }
  li {
    padding-left: 25px;
    margin-top: 4px;
    background: linear-gradient(var(--good), var(--good)) 4px 0.6em / 8px 8px no-repeat;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
    margin-top: 21px;
  }
  .acts button {
    padding: 9px 17px 11px;
    border-radius: var(--r-button);
    font-size: 17px;
  }
  .acts .go {
    flex: 1 0 100%;
    font-size: 19px;
  }
  @media (max-width: 720px) {
    .teacher {
      top: 14px;
      left: 14px;
    }
  }
</style>
