<script lang="ts">
  import {
    KEYS,
    KEYS_COCKPIT,
    KEYS_REAL,
    MOUSE,
    MOUSE_AIM,
    MOUSE_YOKE,
    PAD,
  } from '../data/keys.ts';
  import { type Help, levelOf } from '../sim/flight/help.ts';

  let { help, mouse }: { help: Help; mouse: boolean } = $props();

  const sheets = $derived([
    ...(mouse
      ? [{ name: 'Mouse', rows: [...(help.hold ? MOUSE_AIM : MOUSE_YOKE), ...MOUSE] }]
      : []),
    {
      name: 'Keys',
      rows: levelOf(help) === 'real' || !help.hold || !help.engine ? [...KEYS, ...KEYS_REAL] : KEYS,
    },
    { name: 'In the cockpit', rows: KEYS_COCKPIT },
    { name: 'Controller', rows: PAD },
  ]);
</script>

{#each sheets as s (s.name)}
  <h3>{s.name}</h3>
  <dl>
    {#each s.rows as [key, text] (key)}
      <div>
        <dt>{key}</dt>
        <dd>{text}</dd>
      </div>
    {/each}
  </dl>
{/each}

<style>
  h3 {
    margin: 16px 11px 4px;
    font-weight: 600;
  }
  dl {
    margin: 0 11px;
    font-size: 15px;
  }
  div {
    display: flex;
    gap: 14px;
    padding: 5px 0;
    border-top: 1px solid var(--hair);
  }
  dt {
    flex: 0 0 122px;
    font-weight: 600;
  }
  dd {
    color: var(--soft);
  }
</style>
