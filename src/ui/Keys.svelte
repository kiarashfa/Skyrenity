<script lang="ts">
  import { type Help, levelOf } from '../sim/flight/help.ts';

  let { help, mouse }: { help: Help; mouse: boolean } = $props();

  const KEYS = [
    ['Up, Down', 'Nose down, nose up'],
    ['Left, Right', 'Bank and turn'],
    ['W, S', 'More power, less power'],
    ['A, D', 'Rudder, steering on the ground'],
    ['F, V', 'Flaps down, flaps up'],
    ['Space', 'Brakes'],
    ['C, drag', 'Change the view, look around'],
    ['+, -', 'Closer, wider'],
    ['Tab', 'More readings; with Shift fewer'],
    ['Z, Y', 'Small map, levers'],
    ['Esc, P', 'Pause'],
    ['R', 'Start again'],
    ['J', 'Change weather and picture'],
    ['[, ]', 'Move the sun back, forward'],
    ['L', 'Relaxed, Assisted or Real'],
    ['H', 'Landing light'],
    ['B', 'See the air: orange rises, blue sinks'],
    ['U', 'Natural or cinematic look'],
    ['O', 'Sound on, off'],
    ['M, K', 'Mark a moment, save the flight'],
    ['I', 'Measurements'],
  ];
  const REAL = [
    ['T, G', 'Trim nose up, nose down'],
    ['Q, E', 'Propeller slower, faster'],
    ['X', 'Cowl flaps open, closed'],
  ];
  const COCKPIT = [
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
  const MOUSE = [
    ['Wheel', 'More power, less power'],
    ['Right button', 'Look around'],
    ['N', 'Mouse on, mouse off'],
  ];
  const AIM = [['Move', 'Point where you want to fly']];
  const YOKE = [
    ['Move', 'Moves the yoke, back is nose up'],
    ['Click', 'Yoke to the middle'],
  ];
  const PAD = [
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
  const sheets = $derived([
    ...(mouse ? [{ name: 'Mouse', rows: [...(help.hold ? AIM : YOKE), ...MOUSE] }] : []),
    {
      name: 'Keys',
      rows: levelOf(help) === 'real' || !help.hold || !help.engine ? [...KEYS, ...REAL] : KEYS,
    },
    { name: 'In the cockpit', rows: COCKPIT },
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
