<script lang="ts">
  import {
    AXIS_TASKS,
    AxisListener,
    type AxisTask,
    bindAxis,
    bindButton,
    ButtonListener,
    type ButtonTask,
    centeredValue,
    type ControlMap,
    devicesIn,
    emptyMap,
    leverValue,
    parseMap,
    plainName,
  } from '../input/devices.ts';
  import { untrack } from 'svelte';
  import { load, save } from '../platform/store.ts';

  const axisTasks: { id: AxisTask; name: string; ask: string }[] = [
    {
      id: 'pitch',
      name: 'Nose',
      ask: 'Let go of the stick. Pull it all the way back, push it all the way forward, let go.',
    },
    {
      id: 'roll',
      name: 'Bank',
      ask: 'Let go of the stick. Move it all the way right, all the way left, let go.',
    },
    {
      id: 'yaw',
      name: 'Rudder',
      ask: 'Center the pedals. Push the right one all the way, then the left one, then center them.',
    },
    {
      id: 'throttle',
      name: 'Throttle',
      ask: 'Move the lever to idle, then to full power, and leave it there.',
    },
    {
      id: 'propeller',
      name: 'Propeller',
      ask: 'Move the lever to its slow end, then all the way forward, and leave it there.',
    },
    {
      id: 'brakeLeft',
      name: 'Left brake',
      ask: 'Press the left toe brake all the way and hold it while you choose Done.',
    },
    {
      id: 'brakeRight',
      name: 'Right brake',
      ask: 'Press the right toe brake all the way and hold it while you choose Done.',
    },
  ];
  const buttonTasks: { id: ButtonTask; name: string }[] = [
    { id: 'brake', name: 'Brakes' },
    { id: 'flapsDown', name: 'Flaps down' },
    { id: 'flapsUp', name: 'Flaps up' },
    { id: 'trimUp', name: 'Trim nose up' },
    { id: 'trimDown', name: 'Trim nose down' },
    { id: 'cowlFlaps', name: 'Cowl flaps' },
    { id: 'view', name: 'Change the view' },
    { id: 'lookLeft', name: 'Look left' },
    { id: 'lookRight', name: 'Look right' },
    { id: 'lookUp', name: 'Look up' },
    { id: 'lookDown', name: 'Look down' },
    { id: 'lookAhead', name: 'Look ahead' },
    { id: 'mark', name: 'Mark a moment' },
    { id: 'pause', name: 'Pause' },
    { id: 'restart', name: 'Start again' },
  ];

  let open = $state(false);
  let map = $state<ControlMap>(parseMap(load('controls')) ?? emptyMap());
  let names = $state<string[]>([]);
  /** Position of each control, for the bars: -1 to 1, or 0 to 1 for levers. */
  let live = $state<Partial<Record<AxisTask, number>>>({});
  let asking = $state<AxisTask | ButtonTask | null>(null);
  let ready = $state(false);
  let note = $state('');
  let axis: AxisListener | null = null;
  let button: ButtonListener | null = null;

  const bound = $derived(Object.keys(map.axes).length + Object.keys(map.buttons).length > 0);

  function keep(text = '') {
    const ok = save('controls', bound ? $state.snapshot(map) : null);
    note = ok ? text : 'This browser does not keep settings. Save them to a file instead.';
  }

  $effect(() => {
    if (!open) return;
    let frame = 0;
    const look = () => {
      frame = requestAnimationFrame(look);
      const devices = devicesIn(navigator.getGamepads());
      const now = [...devices.keys()];
      if (now.join('\n') !== names.join('\n')) names = now;
      if (axis) {
        axis.sample(devices);
        ready = axis.found !== null;
      } else if (button) {
        button.sample(devices);
        if (button.found) {
          bindButton(map, asking as ButtonTask, button.found);
          stop();
          keep();
        }
      }
      for (const { id } of axisTasks) {
        const b = map.axes[id];
        const raw = b && devices.get(b.device)?.axes[b.axis];
        if (!b || raw === undefined) delete live[id];
        else live[id] = AXIS_TASKS[id] === 'centered' ? centeredValue(raw, b) : leverValue(raw, b);
      }
    };
    // Only opening and closing starts or ends the watch, not what it sees or changes.
    untrack(look);
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  });

  function stop() {
    axis = button = null;
    asking = null;
    ready = false;
  }

  function askAxis(task: AxisTask) {
    stop();
    asking = task;
    axis = new AxisListener(task);
    // The first look is taken at once: it shows how things stand before the player moves.
    axis.sample(devicesIn(navigator.getGamepads()));
  }

  function askButton(task: ButtonTask) {
    stop();
    asking = task;
    button = new ButtonListener();
    button.sample(devicesIn(navigator.getGamepads()));
  }

  function done() {
    const found = axis?.found;
    if (found) bindAxis(map, asking as AxisTask, found);
    stop();
    keep();
  }

  function where(b: { device: string; axis?: number; button?: number; way?: number }): string {
    const what =
      b.axis !== undefined
        ? `axis ${b.axis + 1}`
        : b.button !== undefined
          ? `button ${b.button + 1}`
          : `hat ${['up', 'right', 'down', 'left'][b.way ?? 0]}`;
    return `${plainName(b.device)}, ${what}`;
  }

  function toFile() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify($state.snapshot(map), null, 1)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'skyrenity-controls.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function fromFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let read: ControlMap | null = null;
    try {
      if (file.size < 200_000) read = parseMap(JSON.parse(await file.text()));
    } catch {
      // Handled below, like any other file that holds no controls.
    }
    if (!read) {
      note = 'This file holds no controls.';
      return;
    }
    map = read;
    keep('Controls loaded.');
  }
</script>

<details bind:open>
  <summary>Joystick, yoke, throttle and pedals</summary>
  <p class="quiet" role="status">
    {#if names.length}
      Connected: {names.map(plainName).join(', ')}.
    {:else}
      Connect the device and press one of its buttons. The browser shows it only then.
    {/if}
    {note}
  </p>
  <p class="quiet">So far this was tried with simulated devices only, not with real ones.</p>

  {#each axisTasks as t (t.id)}
    {@const b = map.axes[t.id]}
    <div class="row">
      <span class="name">{t.name}</span>
      <span class={['bar', AXIS_TASKS[t.id] === 'lever' && 'lever']} aria-hidden="true">
        {#if live[t.id] !== undefined}
          <i
            style:left="{AXIS_TASKS[t.id] === 'lever' ? live[t.id]! * 100 : 50 + live[t.id]! * 50}%"
          ></i>
        {/if}
      </span>
      {#if asking === t.id}
        <button type="button" disabled={!ready} onclick={done}>Done</button>
        <button type="button" class="plain" onclick={stop}>Cancel</button>
      {:else}
        <button type="button" class="plain" aria-label="Set {t.name}" onclick={() => askAxis(t.id)}>
          Set
        </button>
        {#if b}
          <button
            type="button"
            class="plain"
            aria-label="Remove {t.name}"
            onclick={() => {
              delete map.axes[t.id];
              keep();
            }}>Remove</button
          >
        {/if}
      {/if}
    </div>
    {#if asking === t.id}
      <p class="ask" role="status">{t.ask}{ready ? ' Found it. Choose Done.' : ''}</p>
    {:else if b}
      <div class="fine">
        <span>{where(b)}</span>
        <label>
          <input type="checkbox" bind:checked={b.reverse} onchange={() => keep()} /> Reverse
        </label>
        {#if AXIS_TASKS[t.id] === 'centered'}
          <label>
            Dead zone
            <input
              type="range"
              min="0"
              max="0.3"
              step="0.01"
              bind:value={b.rest}
              onchange={() => keep()}
            />
            {(b.rest * 100).toFixed(0)}%
          </label>
          <label>
            Fine in the middle
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              bind:value={b.curve}
              onchange={() => keep()}
            />
            {(b.curve * 100).toFixed(0)}%
          </label>
        {/if}
      </div>
    {/if}
  {/each}

  <h3>Buttons</h3>
  {#each buttonTasks as t (t.id)}
    {@const b = map.buttons[t.id]}
    <div class="row">
      <span class="name">{t.name}</span>
      <span class="what" role={asking === t.id ? 'status' : undefined}>
        {asking === t.id ? 'Press the button or the hat now' : b ? where(b) : ''}
      </span>
      {#if asking === t.id}
        <button type="button" class="plain" onclick={stop}>Cancel</button>
      {:else}
        <button
          type="button"
          class="plain"
          aria-label="Set {t.name}"
          onclick={() => askButton(t.id)}>Set</button
        >
        {#if b}
          <button
            type="button"
            class="plain"
            aria-label="Remove {t.name}"
            onclick={() => {
              delete map.buttons[t.id];
              keep();
            }}>Remove</button
          >
        {/if}
      {/if}
    </div>
  {/each}

  <div class="files">
    <button type="button" class="plain" disabled={!bound} onclick={toFile}>Save to a file</button>
    <label class="plain">
      Load from a file
      <input type="file" accept=".json,application/json" onchange={fromFile} />
    </label>
    <button
      type="button"
      class="plain"
      disabled={!bound}
      onclick={() => {
        map = emptyMap();
        save('controls', null);
        note = 'All devices are free again.';
      }}>Remove all</button
    >
  </div>
</details>

<style>
  details {
    margin: 1.25rem 0;
  }
  summary {
    padding: 0.3rem 0;
    cursor: pointer;
  }
  h3 {
    margin-top: 1rem;
    font-weight: 600;
  }
  .quiet {
    margin: 0.4rem 0;
    color: var(--quiet);
  }
  .row {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    padding: 0.35rem 0;
    border-top: 1px solid var(--line);
  }
  .name {
    flex: 0 0 8.5rem;
  }
  .what {
    flex: 1;
    color: var(--quiet);
  }
  .bar {
    position: relative;
    flex: 1;
    height: 0.5rem;
    border-radius: 0.25rem;
    background: linear-gradient(var(--line), var(--line)) center / 2px 100% no-repeat var(--raised);
  }
  .bar.lever {
    background: var(--raised);
  }
  .bar i {
    position: absolute;
    top: -0.2rem;
    width: 0.4rem;
    height: 0.9rem;
    margin-left: -0.2rem;
    border-radius: 0.15rem;
    background: var(--accent);
  }
  .ask {
    padding: 0.2rem 0 0.6rem;
    color: var(--accent);
  }
  .fine {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    align-items: center;
    padding-bottom: 0.5rem;
    color: var(--quiet);
    font-size: 0.9rem;
  }
  .fine span {
    flex-basis: 100%;
  }
  .fine input[type='range'] {
    width: 6rem;
    vertical-align: middle;
  }
  input {
    accent-color: var(--accent);
  }
  button,
  label.plain {
    padding: 0.2rem 0.8rem;
    border: 1px solid var(--accent);
    border-radius: 0.25rem;
    background: var(--accent);
    color: #10202c;
    cursor: pointer;
  }
  button.plain,
  label.plain {
    border-color: var(--line);
    background: transparent;
    color: inherit;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .files {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--line);
  }
  .files input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }
  .files label:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
