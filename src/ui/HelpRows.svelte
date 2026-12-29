<script lang="ts">
  import { type Help, HELP, type HelpLevel, levelOf } from '../sim/flight/help.ts';
  import Pick from './parts/Pick.svelte';

  let { help, onchange }: { help: Help; onchange: (help: Help) => void } = $props();

  const LEVELS: { id: HelpLevel; name: string; text: string }[] = [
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
  const ROWS = [
    { key: 'rudder', name: 'Works the pedals' },
    { key: 'hold', name: 'Holds nose and bank' },
    { key: 'limits', name: 'No steep bank or nose' },
    { key: 'calm', name: 'Softer gusts, less wind' },
    { key: 'engine', name: 'Sets propeller and cowl flaps' },
  ] as const;
  const YES_NO = [
    { id: true, name: 'On' },
    { id: false, name: 'Off' },
  ];
  const level = $derived(levelOf(help));
</script>

{#each LEVELS as l (l.id)}
  <button
    type="button"
    class="item"
    aria-pressed={level === l.id}
    onclick={() => onchange({ ...HELP[l.id] })}
  >
    <b>{l.name}</b>
    <small class="text">{l.text}</small>
  </button>
{/each}
<h3>{level ? 'One by one' : 'Your own mix'}</h3>
{#each ROWS as r (r.key)}
  <Pick
    name={r.name}
    value={help[r.key]}
    options={YES_NO}
    onpick={(v) => onchange({ ...help, [r.key]: v })}
  />
{/each}
<Pick
  name="Levels the wings"
  value={help.level}
  options={[
    { id: 'always', name: 'Always' },
    { id: 'keys', name: 'With keys' },
    { id: 'never', name: 'Never' },
  ]}
  onpick={(level) => onchange({ ...help, level })}
/>
<Pick
  name="Guards against stalls"
  tip="And against too much speed"
  value={help.guard}
  options={[
    { id: 'firm', name: 'Firmly' },
    { id: 'soft', name: 'Gently' },
    { id: 'off', name: 'Not at all' },
  ]}
  onpick={(guard) => onchange({ ...help, guard })}
/>

<style>
  .text {
    grid-column: 1 / -1;
  }
  h3 {
    margin: 12px 11px 4px;
    font-size: 15px;
    color: var(--soft);
  }
</style>
