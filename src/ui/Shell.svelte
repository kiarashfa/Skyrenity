<script lang="ts">
  import { onMount } from 'svelte';
  import type { BenchReport } from '../app/bench.ts';
  import type { Chart, Hint, HudState, Progress, Simulator, StartPlace } from '../app/simulator.ts';
  import { STARTS } from '../app/start-places.ts';
  import { PLACES } from '../data/places.ts';
  import { SKY_LIST } from '../data/skies.ts';
  import { type Help, HELP, type HelpLevel, levelOf } from '../sim/flight/help.ts';
  import { type Effects, effectsOf } from '../camera/effects.ts';
  import {
    loadView,
    prefersCalm,
    readView,
    saveView,
    type ViewSettings,
  } from '../camera/settings.ts';
  import { loadSettings, saveSettings } from '../audio/settings.ts';
  import CheckPanel from './Checklist.svelte';
  import FailurePanel from './Failures.svelte';
  import StationPanel from './Stations.svelte';
  import Devices from './Devices.svelte';
  import Loading from './Loading.svelte';
  import Stored from './Stored.svelte';
  import { readSwitches, type Switches } from '../platform/switches.ts';
  import { load } from '../platform/store.ts';
  import { askLive } from '../world/live-weather.ts';
  import { fromOwn, readChoice, type WeatherChoice } from '../world/own-weather.ts';
  import { SKIES, type Weather } from '../world/weather.ts';
  import PicturePicker from './Picture.svelte';
  import WeatherPicker from './Weather.svelte';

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
    ['J', 'Change weather, look and camera effects'],
    ['B', 'See the air: orange rises, blue sinks'],
    ['U', 'Natural or cinematic look'],
    ['L', 'Relaxed, Assisted or Real'],
    ['O', 'Sound on, sound off'],
  ];
  const cockpitHelp = [
    ['Point, click', 'Shows a control, moves it'],
    ['Wheel, pull', 'Turns knobs, pulls levers'],
    ['Click a dial', 'Looks at it closely, and back'],
    ['1', 'Show all controls'],
    ['2', 'Checklist'],
    ['3', 'Start the engine by itself'],
    ['4', 'Hide the yokes'],
    ['5', 'Autopilot: hold heading and height'],
    ['6', 'Stations nearby, for NAV 1'],
    ['7', 'GPS up close, and back'],
    ['8', 'Failures: break and repair things'],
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
    ['Press left stick', 'Hand for the controls in the cockpit'],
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
  /** Stands for the hour and the day outside. */
  const NOW = -1;
  const hours = [
    { id: 12.85, name: 'Sunrise' },
    { id: 14, name: 'Morning' },
    { id: 19.7, name: 'Noon' },
    { id: 26.2, name: 'Evening' },
    { id: 27.4, name: 'Sunset' },
    { id: 29.25, name: 'Night' },
    { id: NOW, name: 'As it is now' },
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
  let cold = $state(early('engine') === 'true');
  const grounded = $derived(STARTS[place].flying === null);
  let hint = $state.raw<Hint | null>(null);
  let sound = $state(loadSettings());
  // The page is also built where there is no window to ask.
  let view = $state<ViewSettings>(readView(null, false));
  const firstLook = early('look');
  let help = $state<Help>({ ...HELP[(early('help') as HelpLevel | undefined) ?? 'assisted'] });
  const level = $derived(levelOf(help));
  let weather = $state<WeatherChoice>(readChoice(null));
  const firstSky = early('sky');
  /** The list of skies is open in flight, and what came of the last question for live weather. */
  let changing = $state(false);
  let tab = $state<'weather' | 'picture'>('weather');
  let news = $state('');
  /** The sky of this flight came from the weather service. */
  let credited = $state(false);
  let fresh = $state(false);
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
    { name: 'In the cockpit', rows: cockpitHelp },
    { name: 'Controller', rows: padHelp },
  ]);

  /** The sky that was picked. Without an answer from outside it is the last one from the list. */
  async function skyOf(c: WeatherChoice, latDeg: number, lonDeg: number): Promise<Weather> {
    news = '';
    if (c.source === 'own') return fromOwn(c.own);
    if (c.source === 'live') {
      try {
        const w = await askLive(latDeg, lonDeg);
        credited = true;
        const kt = Math.round(Math.hypot(w.windE, w.windS) / 0.514444);
        news = `Live weather: wind ${kt} kt, ${Math.round((15 + w.warmK) * 1.8 + 32)} °F`;
        return w;
      } catch {
        news = `Live weather is out of reach, so the sky stays "${nameOf(c)}"`;
      }
    }
    return SKIES[c.id];
  }
  const nameOf = (c: WeatherChoice) => SKY_LIST.find((s) => s.id === c.id)?.name ?? c.id;

  /** Picked in flight: the sky changes over the next half minute. */
  async function change(c: WeatherChoice) {
    const s = simulator;
    if (!s) return;
    const w = await skyOf(c, s.place.latDeg, s.place.lonDeg);
    // Somebody may have picked another one while the answer was on its way.
    if (s !== simulator || weather.source !== c.source || weather.id !== c.id) return;
    if (c.source === 'live' && news.startsWith('Live weather is')) return;
    s.setWeather(w, c.source === 'live');
  }

  async function start(switches: Switches) {
    if (!canvas) return;
    phase = 'loading';
    stats = switches.stats;
    try {
      const { at } = STARTS[place];
      const [{ Simulator }, sky] = await Promise.all([
        import('../app/simulator.ts'),
        // An address that names a sky, and a measured flight, ask nobody.
        switches.sky || switches.bench
          ? SKIES.fair
          : skyOf($state.snapshot(weather), (at.lat * 180) / Math.PI, (at.lon * 180) / Math.PI),
      ]);
      const day = hour === NOW ? Date.now() : Date.UTC(2026, 5, 21) + hour * 3_600_000;
      simulator = new Simulator(
        canvas,
        switches,
        {
          place,
          timeUtc: day,
          mouse,
          help: { ...help },
          weather: sky,
          live: weather.source === 'live',
          cold: cold && grounded,
        },
        {
          hud: (h) => (hud = h),
          // Moved directly: this happens for every picture.
          aim: (at, yoke) => {
            if (!ring) return;
            middle!.style.opacity = at && yoke ? '1' : '0';
            ring.style.opacity = at ? '1' : '0';
            if (at) ring.style.translate = `${at.x * 100}cqw ${at.y * 100}cqh`;
          },
          hint: (h) => (hint = h),
          progress: (p) => (progress = p),
          chart: (c) => (chart = c),
          tile: (west, north, side) => loading?.tile(west, north, side),
          ready: () => {
            phase = 'flying';
            effects = effectsOf(view.look, $state.snapshot(view.effects), prefersCalm());
            // What the live weather is shows for a moment at the beginning.
            if (cold && grounded) {
              simulator?.showChecklist(true);
              simulator?.tell('Follow the checklist, or press 3 to start the engine');
            }
            fresh = true;
            setTimeout(() => (fresh = false), 8000);
          },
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
    if (inside || (cold && grounded)) s.view = 'cockpit';
    void start(s);
  }

  function pickLook(look: ViewSettings['look']) {
    view = { ...view, look };
    saveView($state.snapshot(view));
    showPicture();
  }

  let effects = $state.raw<Effects | null>(null);
  /** Hands look and effects to the flight. An address that names a look keeps it. */
  function showPicture() {
    const v = $state.snapshot(view);
    effects = effectsOf(v.look, v.effects, prefersCalm());
    simulator?.setPicture(v.look, effects);
  }

  function openWeather(on: boolean) {
    changing = on;
    // The mouse may belong to the aircraft; it is needed here now.
    if (on) document.exitPointerLock?.();
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  onMount(() => {
    live = true;
    view = loadView();
    if (firstLook === 'cinematic') pickLook('cinematic');
    weather = readChoice(load('weather'));
    // The page arrives with the usual sky; any other was clicked before it could answer.
    if (firstSky && firstSky !== 'fair') {
      const source = firstSky === 'own' || firstSky === 'live' ? firstSky : 'preset';
      weather = readChoice({ ...weather, source, ...(source === 'preset' && { id: firstSky }) });
    }
    const s = readSwitches(location.search);
    rich = s.mode === 'rich';
    inside = s.view === 'cockpit';
    // Measured flights and fixed views come from an address that asks for them.
    if (s.bench || s.at) void start(s);
    const keys = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyI') stats = !stats;
      if (e.code === 'KeyJ' && phase === 'flying') openWeather(!changing);
      if (e.code === 'KeyU' && phase === 'flying') {
        pickLook(view.look === 'cinematic' ? 'natural' : 'cinematic');
        simulator?.tell(view.look === 'cinematic' ? 'Cinematic look' : 'Natural look');
      }
      if (e.code === 'Escape' && changing) openWeather(false);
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
      {#if grounded}
        <fieldset class="row">
          <legend>Engine</legend>
          <label><input type="radio" name="engine" value={false} bind:group={cold} /> Running</label
          >
          <label>
            <input type="radio" name="engine" value={true} bind:group={cold} /> Off, start it yourself
          </label>
        </fieldset>
      {/if}
      <fieldset class="row">
        <legend>Time of day</legend>
        {#each hours as h (h.id)}
          <label><input type="radio" name="hour" value={h.id} bind:group={hour} /> {h.name}</label>
        {/each}
      </fieldset>
      <WeatherPicker bind:choice={weather} />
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
              value={l.id}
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
            <input type="checkbox" bind:checked={help.calm} /> Softer gusts and less wind
          </label>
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
      <PicturePicker bind:view />
      <fieldset class="row">
        <legend>View</legend>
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

  {#if phase === 'flying' && effects?.bars}
    <div class="bars" aria-hidden="true"></div>
  {/if}
  <div class="glass" aria-hidden="true">
    <div class="ring" bind:this={ring} hidden={phase !== 'flying'}></div>
    <div class="middle" bind:this={middle} hidden={phase !== 'flying'}></div>
  </div>

  {#if phase === 'flying' && hint}
    <p
      class={['hint', hint.x > 0.7 && 'left', hint.y > 0.8 && 'above']}
      style:left={`${hint.x * 100}%`}
      style:top={`${hint.y * 100}%`}
    >
      <b>{hint.name}</b> <span>{hint.state}</span>
    </p>
  {/if}
  {#if phase === 'flying' && hud?.check}
    <CheckPanel
      check={hud.check}
      onstep={(step) => simulator?.showChecklist(true, step)}
      onswitch={(emergency) => simulator?.switchChecklist(emergency)}
      onshow={(part) => simulator?.show(part)}
      onclose={() => simulator?.showChecklist(false)}
    />
  {/if}
  {#if phase === 'flying' && hud?.stations}
    <StationPanel
      lines={hud.stations}
      ontune={(key) => simulator?.tune(key)}
      onclose={() => simulator?.showStations(false)}
    />
  {/if}
  {#if phase === 'flying' && hud?.failures}
    <FailurePanel
      view={hud.failures}
      onrate={(rate) => simulator?.failBy(rate)}
      onset={(name, on) => simulator?.fail(name, on)}
      onshow={() => simulator?.showChance()}
      onrepair={() => simulator?.repair()}
      onclose={() => simulator?.showFailures(false)}
    />
  {/if}
  {#if phase === 'flying' && hud}
    <div class={['hud', hud.inside && 'top']}>
      <span><b>{hud.speedKt.toFixed(0)}</b> kt</span>
      <span><b>{(Math.round(hud.altitudeFt / 10) * 10).toLocaleString('en-US')}</b> ft</span>
      <span><b>{(Math.round(hud.headingDeg) % 360).toString().padStart(3, '0')}</b>°</span>
      <span><b>{(Math.round(hud.climbFpm / 20) * 20 || 0).toLocaleString('en-US')}</b> ft/min</span>
      <span>
        <svg
          class="arrow"
          viewBox="0 0 16 16"
          style:rotate={`${hud.windFrom - hud.headingDeg}deg`}
          style:opacity={hud.windKt < 0.5 ? 0 : 1}
        >
          <path d="M8 1v12M3.5 8.5 8 14l4.5-5.5" />
        </svg>
        <b>{hud.windKt.toFixed(0)}</b> kt wind
      </span>
      {#if hud.airFpm !== null}
        <span class={hud.airFpm > 60 ? 'rising' : hud.airFpm < -60 ? 'sinking' : ''}>
          air <b>{hud.airFpm >= 10 ? '+' : ''}{Math.round(hud.airFpm / 20) * 20 || 0}</b> ft/min
        </span>
      {/if}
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
      {#if hud.pilot}<span>autopilot <b>{hud.pilot}</b></span>{/if}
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
        {#if hud.brake}<p>{hud.parked ? 'Parking brake' : 'Brakes'}</p>{/if}
        {#if hud.click}<p>Click to steer with the mouse</p>{/if}
      {/if}
      {#if hud.note}<p>{hud.note}</p>{/if}
      {#if news && (changing || fresh)}<p>{news}</p>{/if}
    </div>
    {#if changing}
      <div class="panel">
        <div class="tabs" role="tablist">
          {#each ['weather', 'picture'] as const as t (t)}
            <button role="tab" aria-selected={tab === t} onclick={() => (tab = t)}>
              {t === 'weather' ? 'Weather' : 'Picture'}
            </button>
          {/each}
        </div>
        {#if tab === 'weather'}
          <WeatherPicker bind:choice={weather} name="sky-aloft" onpick={change} />
        {:else}
          <PicturePicker bind:view name="look-aloft" onpick={showPicture} />
        {/if}
        <button onclick={() => openWeather(false)}>Close (J)</button>
      </div>
    {/if}
    <p class="credit">
      Map: U.S. Geological Survey, USDA, © OpenStreetMap contributors{credited &&
      weather.source === 'live'
        ? ' · Weather: Open-Meteo.com'
        : ''}
    </p>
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
  .hint {
    position: absolute;
    width: max-content;
    max-width: 18rem;
    padding: 0.2rem 0.7rem 0.3rem;
    border-radius: 0.3rem;
    background: #0a0c10d9;
    pointer-events: none;
    translate: 1.1rem 1.1rem;
  }
  .hint.left {
    translate: calc(-100% - 0.8rem) 1.1rem;
  }
  .hint.above {
    translate: 1.1rem calc(-100% - 0.6rem);
  }
  .hint.left.above {
    translate: calc(-100% - 0.8rem) calc(-100% - 0.6rem);
  }
  .hint b {
    display: block;
    font-weight: 600;
  }
  .hint span {
    color: #cfd8df;
    font-variant-numeric: tabular-nums;
  }
  /* The switches of the cockpit lie at the bottom. */
  .hud.top {
    top: 0.6rem;
    bottom: auto;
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
  .arrow {
    display: inline-block;
    width: 1.15rem;
    height: 1.15rem;
    vertical-align: -0.1rem;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2.2;
  }
  .rising {
    color: #ffb27a;
  }
  .sinking {
    color: #9cc6ff;
  }
  /* Two black bars that leave a picture 2.39 times as wide as high. */
  .bars {
    --bar: max(0px, (100dvh - 100vw / 2.39) / 2);
    position: absolute;
    inset: 0;
    border: solid #000;
    border-width: var(--bar) 0;
    pointer-events: none;
    animation: bars 0.6s ease-out;
  }
  @keyframes bars {
    from {
      border-width: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bars {
      animation: none;
    }
  }
  .tabs {
    display: flex;
    gap: 0.5rem;
    margin-top: 1rem;
  }
  .tabs button {
    padding: 0.35rem 0.9rem;
    border: 1px solid var(--line);
    background: none;
    color: inherit;
    font-weight: 500;
  }
  .tabs button[aria-selected='true'] {
    border-color: var(--accent);
    color: var(--accent);
  }
  .panel {
    position: absolute;
    top: 3.6rem;
    right: 1rem;
    width: min(23rem, 100% - 2rem);
    max-height: calc(100% - 8rem);
    overflow: auto;
    padding: 0.25rem 1.25rem 1.25rem;
    border-radius: 0.4rem;
    background: #0a0c10d9;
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
