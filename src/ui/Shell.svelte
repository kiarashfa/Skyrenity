<script lang="ts">
  import { onMount } from 'svelte';
  import type { BenchReport } from '../app/bench.ts';
  import type { Chart, HudState, Progress, Simulator, StartPlace } from '../app/simulator.ts';
  import { PLACES } from '../data/places.ts';
  import { type Help, HELP, type HelpLevel, levelOf } from '../sim/flight/help.ts';
  import { loadView, saveView } from '../camera/settings.ts';
  import { loadSettings, saveSettings } from '../audio/settings.ts';
  import Devices from './Devices.svelte';
  import Loading from './Loading.svelte';
  import Stored from './Stored.svelte';
  import { readSwitches, type Switches } from '../platform/switches.ts';

  type Phase = 'setup' | 'loading' | 'flying' | 'report' | 'message';

  const keyHelp = [
    ['Up, Down', 'Nose down, nose up'],
    ['Left, Right', 'Bank and turn'],
    ['W, S', 'More power, less power'],
    ['A, D', 'Rudder, steering on the ground'],
    ['F, V', 'Flaps down, flaps up'],
    ['Space', 'Brakes'],
    ['C, drag', 'Change the view, look around'],
    ['+, -', 'Closer, wider'],
    ['R, P', 'Start again, pause'],
    ['M, K', 'Mark a moment, save the flight'],
    ['H', 'Landing light on, off'],
    ['L', 'Relaxed, Assisted or Real'],
    ['O', 'Sound on, sound off'],
  ];
  const aimHelp = [['Move', 'Point where you want to fly']];
  const mouseHelp = [
    ['Wheel', 'More power, less power'],
    ['Right button', 'Look around'],
    ['N', 'Mouse on, mouse off'],
  ];
  const padHelp = [
    ['Left stick', 'Nose and bank'],
    ['Right stick', 'Look around'],
    ['Triggers', 'Right for more power, left for less'],
    ['Shoulders', 'Rudder, steering on the ground'],
    ['Pad up, down', 'Trim the nose'],
    ['Pad left, right', 'Flaps up, flaps down'],
    ['Bottom button', 'Brakes'],
    ['Top, left button', 'Change the view, mark a moment'],
  ];
  const levels: { id: HelpLevel; name: string; text: string }[] = [
    {
      id: 'relaxed',
      name: 'Relaxed',
      text: 'Gentle, level by itself, cannot stall or go too fast',
    },
    {
      id: 'assisted',
      name: 'Assisted',
      text: 'Holds the nose and keeps turns clean, the rest is up to you',
    },
    { id: 'real', name: 'Real', text: 'Yoke, pedals, trim and levers are yours' },
  ];
  const realHelp = [
    ['T, G', 'Trim nose up, nose down'],
    ['Q, E', 'Propeller slower, faster'],
    ['X', 'Cowl flaps open, closed'],
  ];
  const yokeHelp = [
    ['Move', 'Moves the yoke, back is nose up'],
    ['Click', 'Yoke to the middle'],
  ];
  const hours = [
    { id: 12.85, name: 'Sunrise' },
    { id: 14, name: 'Morning' },
    { id: 19.7, name: 'Noon' },
    { id: 26.2, name: 'Evening' },
    { id: 27.4, name: 'Sunset' },
    { id: 29.25, name: 'Night' },
  ];
  const NOTHING: Progress = {
    loaded: 0,
    network: 0,
    total: 50,
    stage: 'files',
  };
  const base = (import.meta.env.BASE_URL + '/').replace('//', '/');

  let phase = $state<Phase>('setup');
  /** The page can be seen before it can answer; until then the button must not look ready. */
  let live = $state(false);
  /** What was picked on the page before it came to life; otherwise that choice would be lost. */
  function early(name: string): string | undefined {
    if (typeof document === 'undefined') return undefined;
    return document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
  }
  let place = $state<StartPlace>(PLACES.find((p) => p.id === early('place'))?.id ?? 'runway');
  let hour = $state(Number(early('hour') ?? 19.7));
  let inside = $state(false);
  let rich = $state(false);
  let mouse = $state(early('hands') === 'true');
  let sound = $state(loadSettings());
  // The page is also built where there is no window to ask.
  let view = $state({ head: 1 });
  let help = $state<Help>({ ...HELP.assisted });
  const level = $derived(levelOf(help));
  let ring = $state<HTMLElement>();
  let middle = $state<HTMLElement>();
  let message = $state('');
  let progress = $state<Progress>(NOTHING);
  let chart = $state.raw<Chart | null>(null);
  let loading = $state<Loading>();
  let hud = $state<HudState | null>(null);
  let report = $state<BenchReport | null>(null);
  let stats = $state(false);
  let canvas = $state<HTMLCanvasElement>();
  let simulator: Simulator | undefined;

  const sheets = $derived([
    ...(mouse
      ? [{ name: 'Mouse', rows: [...(help.hold ? aimHelp : yokeHelp), ...mouseHelp] }]
      : []),
    {
      name: 'Keys',
      rows: level === 'real' || !help.hold || !help.engine ? [...keyHelp, ...realHelp] : keyHelp,
    },
    { name: 'Controller', rows: padHelp },
  ]);

  async function start(switches: Switches) {
    if (!canvas) return;
    phase = 'loading';
    stats = switches.stats;
    try {
      const { Simulator } = await import('../app/simulator.ts');
      const day = Date.UTC(2026, 5, 21) + hour * 3_600_000;
      simulator = new Simulator(
        canvas,
        switches,
        { place, timeUtc: day, mouse, help: { ...help } },
        {
          hud: (h) => (hud = h),
          // Moved directly: this happens for every picture.
          aim: (at, yoke) => {
            if (!ring) return;
            middle!.style.opacity = at && yoke ? '1' : '0';
            ring.style.opacity = at ? '1' : '0';
            if (at) ring.style.translate = `${at.x * 100}cqw ${at.y * 100}cqh`;
          },
          progress: (p) => (progress = p),
          chart: (c) => (chart = c),
          tile: (west, north, side) => loading?.tile(west, north, side),
          ready: () => (phase = 'flying'),
          report: (r) => {
            report = r;
            phase = 'report';
          },
          lost: () => show('The graphics chip stopped responding. Reload the page to fly again.'),
        },
      );
      if (import.meta.env.DEV) Object.assign(window, { simulator });
      await simulator.start();
    } catch (e) {
      simulator?.dispose();
      show(
        e instanceof Error && e.message === 'WebGL2 is not available'
          ? 'This browser cannot draw the world: WebGL2 is missing or switched off. A current version of Chrome or Edge on a computer should work.'
          : 'The flight could not start. Check the connection, then reload the page.',
      );
      if (import.meta.env.DEV) console.warn(e);
    }
  }

  function show(text: string) {
    message = text;
    phase = 'message';
  }

  function fly() {
    const s = readSwitches(location.search);
    if (rich) s.mode = 'rich';
    if (inside) s.view = 'cockpit';
    void start(s);
  }

  onMount(() => {
    live = true;
    view = loadView();
    const s = readSwitches(location.search);
    rich = s.mode === 'rich';
    inside = s.view === 'cockpit';
    // Measured flights and fixed views come from an address that asks for them.
    if (s.bench || s.at) void start(s);
    const keys = (e: KeyboardEvent) => {
      if (e.code === 'KeyI') stats = !stats;
    };
    window.addEventListener('keydown', keys);
    return () => {
      window.removeEventListener('keydown', keys);
      simulator?.dispose();
    };
  });
</script>

<main class="shell">
  <h1 class="sr-only">Fly over San Francisco Bay</h1>
  <canvas bind:this={canvas} class:covered={phase !== 'flying' && phase !== 'report'}></canvas>

  {#if phase === 'setup'}
    <div class="sheet">
      <p><a href={base}>Skyrenity</a></p>
      <h2>Choose a flight</h2>
      <fieldset>
        <legend>Start</legend>
        {#each PLACES as p (p.id)}
          <label class="choice">
            <input type="radio" name="place" value={p.id} bind:group={place} />
            <span><b>{p.name}</b><small>{p.text}</small></span>
          </label>
        {/each}
      </fieldset>
      <fieldset class="row">
        <legend>Time of day</legend>
        {#each hours as h (h.id)}
          <label><input type="radio" name="hour" value={h.id} bind:group={hour} /> {h.name}</label>
        {/each}
      </fieldset>
      <fieldset class="row">
        <legend>Fly with</legend>
        <label><input type="radio" name="hands" value={false} bind:group={mouse} /> Keys</label>
        <label><input type="radio" name="hands" value={true} bind:group={mouse} /> Mouse</label>
        <span class="aside">A controller joins in as soon as it is used.</span>
      </fieldset>
      <Devices />
      <fieldset>
        <legend>Help from the co-pilot</legend>
        {#each levels as l (l.id)}
          <label class="choice">
            <input
              type="radio"
              name="help"
              checked={level === l.id}
              onchange={() => (help = { ...HELP[l.id] })}
            />
            <span><b>{l.name}</b><small>{l.text}</small></span>
          </label>
        {/each}
        <details>
          <summary>Choose each help{level ? '' : ' (your own mix)'}</summary>
          <label><input type="checkbox" bind:checked={help.rudder} /> Works the pedals</label>
          <label>
            <input type="checkbox" bind:checked={help.hold} /> Holds nose and bank where you leave them
          </label>
          <label><input type="checkbox" bind:checked={help.limits} /> No steep bank or nose</label>
          <label>
            <input type="checkbox" bind:checked={help.engine} /> Sets propeller lever and cowl flaps
          </label>
          <label>
            Levels the wings when you let go
            <select bind:value={help.level}>
              <option value="always">always</option>
              <option value="keys">with keys only</option>
              <option value="never">never</option>
            </select>
          </label>
          <label>
            Guards against stall and too much speed
            <select bind:value={help.guard}>
              <option value="firm">firmly</option>
              <option value="soft">with a gentle push</option>
              <option value="off">not at all</option>
            </select>
          </label>
        </details>
      </fieldset>
      <fieldset class="row">
        <legend>Picture</legend>
        <label><input type="checkbox" bind:checked={inside} /> Start in the cockpit</label>
        <label><input type="checkbox" bind:checked={rich} /> Richer picture at 30 fps</label>
        <label>
          Head movement in the seat
          <input
            type="range"
            min="0"
            max="2"
            step="0.1"
            bind:value={view.head}
            onchange={() => saveView($state.snapshot(view))}
          />
          {(view.head * 100).toFixed(0)}%
        </label>
      </fieldset>
      <fieldset class="row">
        <legend>Sound</legend>
        <label>
          <input
            type="checkbox"
            bind:checked={sound.on}
            onchange={() => saveSettings($state.snapshot(sound))}
          /> On
        </label>
        <label>
          Volume
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            disabled={!sound.on}
            bind:value={sound.volume}
            onchange={() => saveSettings($state.snapshot(sound))}
          />
        </label>
      </fieldset>
      <Stored />
      <button onclick={fly} disabled={!live}>Start the flight</button>
      {#each sheets as h (h.name)}
        <h3>{h.name}</h3>
        <dl class="keys">
          {#each h.rows as [key, text] (key)}
            <div>
              <dt>{key}</dt>
              <dd>{text}</dd>
            </div>
          {/each}
        </dl>
      {/each}
      <p class="quiet">
        {#if !help.hold}
          To take off, use full power, keep it straight with A and D, and pull gently at 55 knots.
        {:else if mouse}
          To take off, turn the wheel up to 100% power, and at 55 knots point a little above the
          horizon.
        {:else}
          To take off, hold W until the power is at 100%, then hold Down gently at 55 knots.
        {/if}
        The brackets [ and ] move the sun, I shows measurements.
      </p>
    </div>
  {:else if phase === 'loading'}
    <Loading bind:this={loading} {place} {progress} {chart} />
  {:else if phase === 'message'}
    <div class="sheet" role="alert">
      <h2>No flight right now</h2>
      <p>{message}</p>
      <p><a href={base}>Back to the start</a></p>
    </div>
  {/if}

  <div class="glass" aria-hidden="true">
    <div class="ring" bind:this={ring} hidden={phase !== 'flying'}></div>
    <div class="middle" bind:this={middle} hidden={phase !== 'flying'}></div>
  </div>

  {#if phase === 'flying' && hud}
    <div class="hud">
      <span><b>{hud.speedKt.toFixed(0)}</b> kt</span>
      <span><b>{(Math.round(hud.altitudeFt / 10) * 10).toLocaleString('en-US')}</b> ft</span>
      <span><b>{(Math.round(hud.headingDeg) % 360).toString().padStart(3, '0')}</b>°</span>
      <span><b>{(Math.round(hud.climbFpm / 20) * 20 || 0).toLocaleString('en-US')}</b> ft/min</span>
      <span><b>{(hud.power * 100).toFixed(0)}</b>% power</span>
      <span><b>{(Math.round(hud.rpm / 10) * 10).toLocaleString('en-US')}</b> rpm</span>
      <span><b>{hud.flapsDeg.toFixed(0)}</b>° flaps</span>
      {#if hud.trim !== null}
        <span
          ><b>{Math.abs(hud.trim * 100).toFixed(0)}</b>% trim {hud.trim < 0 ? 'down' : 'up'}</span
        >
      {/if}
      {#if hud.levers}
        <span><b>{(hud.levers.propeller * 100).toFixed(0)}</b>% propeller</span>
        <span>cowl flaps <b>{hud.levers.cowlFlaps ? 'open' : 'closed'}</b></span>
      {/if}
      <span>{hud.help}</span>
    </div>
    <div class="notes" role="status">
      {#if hud.over}
        <p><b>{hud.over}</b> Press R to start again.</p>
      {:else if hud.paused}
        <p>Paused. Press P to go on.</p>
      {:else}
        {#if hud.stall}<p class="warn">Stall horn: nose down, more power</p>{/if}
        {#if hud.tooFast}<p class="warn">Too fast: less power, nose up gently</p>{/if}
        {#if hud.brake}<p>Brakes</p>{/if}
        {#if hud.click}<p>Click to steer with the mouse</p>{/if}
      {/if}
      {#if hud.note}<p>{hud.note}</p>{/if}
    </div>
    <p class="credit">Map: U.S. Geological Survey, USDA, © OpenStreetMap contributors</p>
    {#if stats}
      <div class="stats">
        <p>
          {hud.fps.toFixed(0)} fps · graphics {hud.gpuMs.toFixed(1)} ms · main {hud.mainMs.toFixed(
            1,
          )} ms · level {hud.level}
        </p>
        <p>{hud.line}</p>
        {#each hud.parts as [name, ms] (name)}
          <p>{name}: {ms.toFixed(2)} ms</p>
        {/each}
      </div>
    {/if}
  {/if}

  {#if phase === 'report' && report}
    <pre class="stats" id="report">{JSON.stringify(report, null, 1)}</pre>
  {/if}
</main>

<style>
  .shell {
    position: relative;
    height: 100dvh;
    display: grid;
    place-items: center;
    overflow: auto;
    background: var(--ground);
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
  }
  canvas.covered {
    visibility: hidden;
  }
  .sheet {
    position: relative;
    width: min(34rem, 100% - 2rem);
    margin: 2rem 0;
  }
  h2 {
    margin: 0.75rem 0;
    font-size: 1.75rem;
    font-weight: 600;
  }
  fieldset {
    margin: 1.25rem 0;
  }
  legend {
    margin-bottom: 0.4rem;
    color: var(--quiet);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1.5rem;
  }
  .choice {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    padding: 0.55rem 0;
    border-top: 1px solid var(--line);
  }
  .choice small {
    display: block;
    color: var(--quiet);
  }
  input {
    accent-color: var(--accent);
  }
  button {
    padding: 0.75rem 1.4rem;
    border-radius: 0.3rem;
    background: var(--accent);
    color: #10202c;
    font-weight: 600;
    cursor: pointer;
  }
  .aside {
    color: var(--quiet);
  }
  .quiet {
    margin-top: 1.25rem;
    color: var(--quiet);
  }
  h3 {
    margin-top: 1.25rem;
    font-weight: 600;
  }
  h3 + .keys {
    margin-top: 0.25rem;
  }
  .glass {
    position: absolute;
    inset: 0;
    overflow: hidden;
    container-type: size;
    pointer-events: none;
  }
  .ring {
    position: absolute;
    top: -16px;
    left: -16px;
    width: 32px;
    height: 32px;
    border: 3px solid #fff;
    border-radius: 50%;
    box-shadow:
      0 0 0 1px #0008,
      inset 0 0 0 1px #0008;
    opacity: 0;
  }
  .middle {
    position: absolute;
    top: calc(50% - 3px);
    left: calc(50% - 3px);
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0 0 1px #0008;
    opacity: 0;
  }
  details {
    margin-top: 0.5rem;
  }
  details label {
    display: block;
    padding: 0.3rem 0;
  }
  summary {
    padding: 0.3rem 0;
    cursor: pointer;
  }
  select {
    margin-left: 0.4rem;
    padding: 0.15rem 0.4rem;
    border: 1px solid var(--line);
    border-radius: 0.25rem;
    background: var(--ground);
    color: inherit;
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
    gap: 0.25rem 1.5rem;
    margin-top: 1.25rem;
  }
  .keys div {
    display: flex;
    gap: 0.75rem;
  }
  .keys dt {
    flex: 0 0 7.5rem;
    font-weight: 600;
  }
  .keys dd {
    color: var(--quiet);
  }
  .hud,
  .notes,
  .stats,
  .credit {
    position: absolute;
    text-shadow: 0 1px 2px #000a;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .hud {
    bottom: 1rem;
    left: 50%;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.25rem 1.75rem;
    width: max-content;
    padding: 0.2rem 1rem 0.3rem;
    border-radius: 0.3rem;
    background: #0a0c1099;
    max-width: calc(100% - 1rem);
    transform: translateX(-50%);
  }
  .notes {
    top: 18%;
    left: 50%;
    text-align: center;
    font-size: 1.15rem;
    transform: translateX(-50%);
  }
  .notes p {
    width: fit-content;
    margin: 0.25rem auto;
    padding: 0.2rem 0.9rem;
    border-radius: 0.3rem;
    background: #0a0c1099;
  }
  .warn {
    color: #ffc46b;
    font-weight: 600;
  }
  .hud b {
    font-size: 1.4rem;
    font-weight: 600;
  }
  .credit {
    right: 0.6rem;
    bottom: 0.4rem;
    font-size: 0.75rem;
  }
  .stats {
    top: 0.5rem;
    left: 0.5rem;
    max-height: 95vh;
    overflow: auto;
    padding: 0.5rem 0.75rem;
    background: #0a0c10cc;
    font-size: 0.8rem;
    line-height: 1.35;
  }
</style>
