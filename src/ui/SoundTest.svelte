<script lang="ts">
  import { onMount } from 'svelte';
  import { plainTone, readTone, type Tone } from '../audio/cues.ts';
  import type { Knock, KnockName } from '../audio/knock.ts';
  import { morse, type Note } from '../audio/speaker.ts';
  import {
    BLOWS,
    MOVES,
    type Scene,
    SCENES,
    type Sounding,
    soundingCues,
  } from '../audio/scenes.ts';
  import { loadSettings, loadTone, saveSettings, saveTone } from '../audio/settings.ts';
  import { Sound } from '../audio/sound.ts';
  import { CARDINAL_TONE, CARDINAL_VOICE } from '../data/aircraft/cessna-177b-sound.ts';
  import { cessna177b } from '../data/aircraft/cessna-177b.ts';

  const KNOT = 0.514444;
  const diameter = cessna177b.propeller!.diameter;
  const own = readTone(CARDINAL_TONE);

  type Row<K> = { id: K; name: string; ask: string };
  const tones: { name: string; rows: Row<keyof Tone>[] }[] = [
    {
      name: 'Engine and propeller',
      rows: [
        { id: 'exhaust', name: 'Engine', ask: 'Beats of the four cylinders' },
        { id: 'propeller', name: 'Propeller', ask: 'Beat of the blades and their rush' },
        { id: 'machinery', name: 'Valves', ask: 'Ticking, heard best at idle' },
        { id: 'muffler', name: 'Muffler', ask: 'Left dull, right bright and raw' },
        { id: 'pipes', name: 'Pipes', ask: 'How much the exhaust pipes ring' },
        { id: 'uneven', name: 'Unevenness', ask: 'Left smooth, right rough and lumpy' },
      ],
    },
    {
      name: 'Cabin',
      rows: [
        { id: 'boom', name: 'Low drone', ask: 'Deep part, felt more than heard' },
        { id: 'cabin', name: 'Cabin walls', ask: 'Left muffled, right thin and open' },
        {
          id: 'calm',
          name: 'Getting used to it',
          ask: 'How much a steady noise fades in a minute',
        },
        { id: 'lift', name: 'Quiet moments', ask: 'How much idling and gliding are brought up' },
      ],
    },
    {
      name: 'Air',
      rows: [
        { id: 'wind', name: 'Wind', ask: 'Air over the cabin' },
        { id: 'windPitch', name: 'Wind color', ask: 'Left deep, right sharp' },
        { id: 'hiss', name: 'Hiss', ask: 'Air at doors and windows' },
        { id: 'buffet', name: 'Stall shaking', ask: 'Torn air on wing and tail' },
        { id: 'warning', name: 'Stall horn', ask: 'Loudness of the alarm' },
        { id: 'warningPitch', name: 'Horn pitch', ask: 'Left lower, right higher' },
      ],
    },
    {
      name: 'Weather',
      rows: [
        { id: 'rain', name: 'Rain', ask: 'Loudness of drops on roof and windows' },
        { id: 'rainPitch', name: 'Rain color', ask: 'Left dull, right bright' },
        { id: 'rainDrops', name: 'Single drops', ask: 'Left an even wash, right more knocking' },
        { id: 'thunder', name: 'Thunder', ask: 'Loudness after a flash' },
      ],
    },
    {
      name: 'Ground',
      rows: [
        { id: 'tires', name: 'Rolling', ask: 'Tires on pavement and grass' },
        { id: 'squeal', name: 'Squeal', ask: 'Chirp at touchdown, locked wheels' },
        { id: 'thump', name: 'Landing blow', ask: 'Wheels meeting the ground' },
      ],
    },
    {
      name: 'Cockpit',
      rows: [
        { id: 'clicks', name: 'Switches and levers', ask: 'Loudness of everything a hand moves' },
        { id: 'clickPitch', name: 'Color of the switches', ask: 'Left dull, right bright' },
        { id: 'starter', name: 'Starter', ask: 'Electric motor that turns the engine' },
        { id: 'motors', name: 'Small motors', ask: 'Flaps and fuel pump' },
        { id: 'gyros', name: 'Gyros', ask: 'Fine whine, heard with the engine off' },
        { id: 'signals', name: 'Signals', ask: 'Morse code of stations, tones of the GPS' },
      ],
    },
  ];
  const switches: { id: KnockName; name: string; side: number }[] = [
    { id: 'rocker', name: 'Switch', side: -0.1 },
    { id: 'master', name: 'Master switch', side: -0.2 },
    { id: 'key', name: 'Ignition key', side: -0.2 },
    { id: 'toggle', name: 'Autopilot switch', side: 0.5 },
    { id: 'button', name: 'Push button', side: 0.5 },
    { id: 'detent', name: 'Radio knob', side: 0.5 },
    { id: 'soft', name: 'Smooth knob', side: 0 },
    { id: 'pop', name: 'Breaker pops out', side: 1 },
    { id: 'push', name: 'Breaker goes in', side: 1 },
    { id: 'pull', name: 'Pull knob', side: 0.4 },
    { id: 'notch', name: 'Flap lever', side: 0.8 },
    { id: 'valve', name: 'Fuel selector', side: 0.5 },
    { id: 'primer', name: 'Primer', side: -0.4 },
    { id: 'ratchet', name: 'Parking brake', side: -0.2 },
    { id: 'relay', name: 'Battery relay', side: 0.4 },
    { id: 'pinion', name: 'Starter engages', side: 0 },
  ];
  type Part = Row<keyof Sounding> & { most: number; least?: number; show: (v: number) => string };
  const percent = (v: number) => `${(v * 100).toFixed(0)}%`;
  const parts: Part[] = [
    { id: 'rpm', name: 'Engine speed', ask: '', most: 2800, show: (v) => `${v.toFixed(0)} rpm` },
    {
      id: 'intake',
      name: 'Power',
      ask: '',
      least: 0.3,
      most: 1,
      show: (v) => `${(v * 29.92).toFixed(0)} inches`,
    },
    {
      id: 'speed',
      name: 'Airspeed',
      ask: '',
      most: 85,
      show: (v) => `${(v / KNOT).toFixed(0)} knots`,
    },
    { id: 'flaps', name: 'Flaps', ask: '', most: 1, show: percent },
    { id: 'slip', name: 'Slipping', ask: '', most: 0.4, show: (v) => `${(v * 57.3).toFixed(0)}°` },
    { id: 'warning', name: 'Stall warning', ask: '', most: 1, show: percent },
    { id: 'buffet', name: 'Shaking', ask: '', most: 1, show: percent },
    { id: 'weight', name: 'Weight on wheels', ask: '', most: 1, show: percent },
    {
      id: 'roll',
      name: 'Rolling speed',
      ask: '',
      most: 40,
      show: (v) => `${(v / KNOT).toFixed(0)} knots`,
    },
    { id: 'rough', name: 'Grass', ask: '', most: 1, show: percent },
    { id: 'rain', name: 'Rain', ask: '', most: 1, show: percent },
    { id: 'starter', name: 'Starter', ask: '', most: 1, show: percent },
    { id: 'flapMotor', name: 'Flap motor', ask: '', most: 1, show: percent },
    { id: 'pump', name: 'Fuel pump', ask: '', most: 1, show: percent },
    { id: 'gyros', name: 'Vacuum gyros', ask: '', most: 1, show: percent },
    { id: 'turnGyro', name: 'Electric gyro', ask: '', most: 1, show: percent },
  ];

  let playing = $state(false);
  let inside = $state(true);
  let scene = $state<Scene>(SCENES.find((s) => s.id === 'cruise')!);
  let flight = $state<Sounding>({ ...SCENES.find((s) => s.id === 'cruise')!.at });
  let tone = $state<Tone>(loadTone(CARDINAL_TONE));
  let original = $state(false);
  let settings = $state(loadSettings());
  let note = $state('');
  let picture = $state<HTMLCanvasElement>();
  let sound: Sound | null = null;
  let blow = 0;
  /** Distance of the next thunder, m. */
  let flash = 0;
  /** Controls that move, and tones, with the next picture. */
  let knocks: Knock[] = [];
  let notes: Note[] | null = null;
  let begun = 0;
  let frame = 0;
  const changed = $derived(
    Object.keys(own).some((k) => tone[k as keyof Tone] !== own[k as keyof Tone]),
  );

  async function toggle() {
    if (playing) return stop();
    playing = true;
    note = '';
    sound = await Sound.start(CARDINAL_VOICE, heard());
    if (!sound) {
      playing = false;
      note = 'This browser cannot play the sound.';
      return;
    }
    sound.setVolume(settings.volume);
    begun = performance.now();
    cancelAnimationFrame(frame);
    turn();
  }

  function stop() {
    cancelAnimationFrame(frame);
    playing = false;
    sound?.dispose();
    sound = null;
  }

  const heard = (): Tone => (original ? own : $state.snapshot(tone));

  let last = 0;
  function turn() {
    frame = requestAnimationFrame(turn);
    if (!sound) return;
    const now = performance.now();
    const cues = soundingCues(flight, diameter, inside);
    if (scene.seconds && scene.change) {
      const t = ((now - begun) / 1000) % scene.seconds;
      scene.change(t, cues);
      for (const [at, sink] of BLOWS[scene.id] ?? []) if (last < at && t >= at) cues.impact = sink;
      for (const [at, name] of MOVES[scene.id] ?? []) {
        if (last < at && t >= at) knocks.push({ name, loud: 1, side: 0 });
      }
      last = t;
    }
    if (blow) cues.impact = blow;
    blow = 0;
    if (flash) Object.assign(cues, { thunder: 1, flash, side: Math.random() * 1.6 - 0.8 });
    flash = 0;
    sound.knock(knocks);
    knocks = [];
    if (notes) sound.play(notes);
    notes = null;
    sound.cue(cues);
    draw();
  }

  /** The sound as a picture: pitch to the right on a scale like that of the ear, loudness up. */
  function draw() {
    const pen = picture?.getContext('2d');
    if (!pen || !sound || !picture) return;
    const { analyser } = sound;
    const { width, height } = picture;
    const levels = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(levels);
    const nyquist = sound.state.rate / 2;
    pen.clearRect(0, 0, width, height);
    pen.strokeStyle = '#35505f';
    pen.fillStyle = '#a9bfca';
    pen.font = '20px system-ui, sans-serif';
    const place = (hz: number) => (Math.log(hz / 25) / Math.log(12000 / 25)) * width;
    pen.beginPath();
    for (const hz of [50, 100, 200, 500, 1000, 2000, 5000]) {
      pen.moveTo(place(hz), 0);
      pen.lineTo(place(hz), height - 26);
      pen.fillText(hz < 1000 ? `${hz}` : `${hz / 1000}k`, place(hz) + 5, height - 6);
    }
    pen.stroke();
    pen.strokeStyle = '#ffc46b';
    pen.lineWidth = 2;
    pen.beginPath();
    for (let x = 0; x < width; x += 2) {
      const [from, to] = [x, x + 2].map(
        (p) => ((25 * (12000 / 25) ** (p / width)) / nyquist) * levels.length,
      ) as [number, number];
      let top = -200;
      for (let k = Math.floor(from); k <= Math.max(Math.floor(from), to); k++) {
        top = Math.max(top, levels[k] ?? -200);
      }
      pen.lineTo(x, (height - 26) * Math.min(1, Math.max(0, (-15 - top) / 85)));
    }
    pen.stroke();
  }

  function choose(s: Scene) {
    scene = s;
    flight = { ...s.at };
    begun = performance.now();
    last = 0;
    if (!playing) void toggle();
  }

  function shape() {
    original = false;
    sound?.setTone(heard());
    if (!saveTone(changed ? $state.snapshot(tone) : null)) {
      note = 'This browser does not keep settings.';
    }
  }

  function reset() {
    tone = { ...own };
    shape();
    note = 'Back to the original.';
  }

  async function copy() {
    const list = Object.entries($state.snapshot(tone)).filter(
      ([k, v]) => v !== plainTone()[k as keyof Tone],
    );
    const text = JSON.stringify(Object.fromEntries(list), null, 1);
    try {
      await navigator.clipboard.writeText(text);
      note = 'Copied.';
    } catch {
      note = text;
    }
  }

  onMount(() => stop);
</script>

<p class="quiet">
  Everything here is made while you listen, without recordings. Headphones or good speakers show the
  low drone, which small speakers leave out.
</p>

<div class="bar">
  <button type="button" onclick={toggle}>{playing ? 'Stop' : 'Play'}</button>
  <label>
    Volume
    <input
      type="range"
      min="0"
      max="1"
      step="0.05"
      bind:value={settings.volume}
      oninput={() => {
        sound?.setVolume(settings.volume);
        saveSettings($state.snapshot(settings));
      }}
    />
  </label>
  <label><input type="radio" name="seat" value={true} bind:group={inside} /> In the cabin</label>
  <label><input type="radio" name="seat" value={false} bind:group={inside} /> Outside</label>
</div>
<p role="status">{note}</p>

<canvas bind:this={picture} width="1200" height="260" aria-hidden="true"></canvas>

<h2>What you hear</h2>
<div class="scenes">
  {#each SCENES as s (s.id)}
    <button type="button" class="plain" aria-pressed={scene.id === s.id} onclick={() => choose(s)}>
      <b>{s.name}</b><small>{s.text}</small>
    </button>
  {/each}
</div>
{#if scene.seconds}
  <p class="quiet">This one plays by itself, again and again.</p>
{:else}
  <div class="rows">
    {#each parts as p (p.id)}
      <label>
        <span>{p.name}</span>
        <input
          type="range"
          min={p.least ?? 0}
          max={p.most}
          step={p.most / 200}
          bind:value={flight[p.id]}
        />
        <output>{p.show(flight[p.id])}</output>
      </label>
    {/each}
  </div>
{/if}
<div class="bar">
  <span>Wheels meet the ground:</span>
  <button type="button" class="plain" disabled={!playing} onclick={() => (blow = 0.3)}
    >softly</button
  >
  <button type="button" class="plain" disabled={!playing} onclick={() => (blow = 1)}>firmly</button>
  <button type="button" class="plain" disabled={!playing} onclick={() => (blow = 2.5)}>hard</button>
</div>
<div class="bar">
  <span>Thunder:</span>
  <button type="button" class="plain" disabled={!playing} onclick={() => (flash = 500)}
    >close by</button
  >
  <button type="button" class="plain" disabled={!playing} onclick={() => (flash = 3000)}
    >3 km away</button
  >
  <button type="button" class="plain" disabled={!playing} onclick={() => (flash = 9000)}
    >far away</button
  >
</div>

<p>Switches and levers, as heard in the cabin:</p>
<div class="bar tight">
  {#each switches as s (s.id)}
    <button
      type="button"
      class="plain"
      disabled={!playing || !inside}
      onclick={() => knocks.push({ name: s.id, loud: 1, side: s.side })}>{s.name}</button
    >
  {/each}
</div>
<div class="bar">
  <span>Signals:</span>
  <button
    type="button"
    class="plain"
    disabled={!playing || !inside}
    onclick={() => (notes = morse('SFO'))}>SFO in Morse code</button
  >
  <button
    type="button"
    class="plain"
    disabled={!playing || !inside}
    onclick={() =>
      (notes = [
        [0, 0.07, 2050, 0.7],
        [0.14, 0.07, 2050, 0.7],
      ])}>GPS, turn ahead</button
  >
</div>

<h2>Shape the sound</h2>
<p class="quiet">
  100% is the sound as it was built. Your changes also count for flights in this browser.
</p>
{#each tones as group (group.name)}
  <h3>{group.name}</h3>
  <div class="rows">
    {#each group.rows as t (t.id)}
      <label>
        <span>{t.name}<small>{t.ask}</small></span>
        <input
          type="range"
          min="0"
          max={t.id === 'warningPitch' ? 1.6 : 2.5}
          step="0.05"
          bind:value={tone[t.id]}
          oninput={shape}
        />
        <output>{percent(tone[t.id])}</output>
      </label>
    {/each}
  </div>
{/each}
<div class="bar">
  <label>
    <input
      type="checkbox"
      bind:checked={original}
      disabled={!changed}
      onchange={() => sound?.setTone(heard())}
    /> Hear the original to compare
  </label>
  <button type="button" class="plain" disabled={!changed} onclick={reset}>Undo all changes</button>
  <button type="button" class="plain" disabled={!changed} onclick={copy}>Copy my settings</button>
</div>

<style>
  h2 {
    margin: 2rem 0 0.75rem;
    font-size: 1.4rem;
    font-weight: 600;
  }
  h3 {
    margin: 1.25rem 0 0.25rem;
    font-weight: 600;
  }
  .quiet,
  small {
    color: var(--quiet);
  }
  small {
    display: block;
    font-size: 0.85rem;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem 1.5rem;
    align-items: center;
    margin: 1rem 0;
  }
  .tight {
    gap: 0.5rem;
  }
  canvas {
    width: 100%;
    height: auto;
    border-radius: 0.3rem;
    background: var(--raised);
  }
  .scenes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .rows label {
    display: grid;
    grid-template-columns: minmax(8rem, 17rem) 1fr 5.5rem;
    gap: 1rem;
    align-items: center;
    padding: 0.35rem 0;
    border-top: 1px solid var(--line);
  }
  output {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  input {
    accent-color: var(--accent);
  }
  input[type='range'] {
    width: 100%;
    min-width: 0;
  }
  .bar input[type='range'] {
    width: 9rem;
    vertical-align: middle;
  }
  @media (max-width: 36rem) {
    .rows label {
      grid-template-columns: 1fr auto;
      gap: 0.25rem 1rem;
    }
    .rows input {
      grid-column: 1 / -1;
      order: 1;
    }
  }
  button {
    padding: 0.45rem 1.2rem;
    border: 1px solid var(--accent);
    border-radius: 0.3rem;
    background: var(--accent);
    color: #10202c;
    font-weight: 600;
    cursor: pointer;
  }
  button.plain {
    border-color: var(--line);
    background: transparent;
    color: inherit;
    font-weight: 400;
    text-align: left;
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--raised);
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
</style>
