<script lang="ts" module>
  export type SettingsPart = 'picture' | 'sound' | 'flying' | 'controls' | 'display' | 'saved';
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { type SoundSettings, saveSettings } from '../audio/settings.ts';
  import { saveView, type ViewSettings } from '../camera/settings.ts';
  import Devices from './Devices.svelte';
  import HelpRows from './HelpRows.svelte';
  import Keys from './Keys.svelte';
  import Pick from './parts/Pick.svelte';
  import Rail from './parts/Rail.svelte';
  import Slide from './parts/Slide.svelte';
  import Picture from './Picture.svelte';
  import { type Prefs, STEPS } from './prefs.ts';
  import Cloud from './Cloud.svelte';
  import Stored from './Stored.svelte';

  interface Props {
    prefs: Prefs;
    view: ViewSettings;
    sound: SoundSettings;
    /** A flight waits behind this page. */
    flying: boolean;
    onprefs: (change: Partial<Prefs>) => void;
    onview: (view: ViewSettings) => void;
    onsound: (sound: SoundSettings) => void;
    /** The part that is open at first. */
    first?: SettingsPart;
    /** Flights or settings have come from a file, or were removed. */
    onchanged: () => void;
    ondone: () => void;
  }
  let {
    prefs,
    view,
    sound,
    flying,
    onprefs,
    onview,
    onsound,
    first = 'picture',
    onchanged,
    ondone,
  }: Props = $props();

  const PARTS = [
    { id: 'picture', name: 'Picture', icon: 'eye' },
    { id: 'sound', name: 'Sound', icon: 'sound' },
    { id: 'flying', name: 'Co-pilot', icon: 'help' },
    { id: 'controls', name: 'Controls', icon: 'keys' },
    { id: 'display', name: 'Display', icon: 'dial' },
    { id: 'saved', name: 'Saved data', icon: 'keep' },
  ] as const;
  let part = $state<SettingsPart>(untrack(() => first));
  const title = $derived(PARTS.find((p) => p.id === part)!.name);
  const steps = STEPS.map((name, id) => ({ id, name }));
  const yesNo = [
    { id: true, name: 'Yes' },
    { id: false, name: 'No' },
  ];

  function hear(change: Partial<SoundSettings>) {
    const next = { ...sound, ...change };
    saveSettings(next);
    onsound(next);
  }
  function see(next: ViewSettings) {
    saveView(next);
    onview(next);
  }
</script>

<h1 class="sr-only">Settings</h1>
<Rail label="Settings" parts={PARTS} open={part} onopen={(id) => (part = id)} />
<section class="drawer wide panel scrolls" aria-label={title}>
  <h2>{title}</h2>
  {#if part === 'picture'}
    <Picture {view} onpick={onview} />
    <Pick
      name="Detail"
      tip="Rich shows more at half the frame rate"
      value={prefs.rich}
      options={[
        { id: false, name: 'Smooth, 60 fps' },
        { id: true, name: 'Rich, 30 fps' },
      ]}
      onpick={(rich) => onprefs({ rich })}
    />
    {#if flying}<p class="note">A change of detail counts from the next flight on.</p>{/if}
  {:else if part === 'sound'}
    <Pick
      name="Sound"
      value={sound.on}
      options={[
        { id: true, name: 'On' },
        { id: false, name: 'Off' },
      ]}
      onpick={(on) => hear({ on })}
    />
    <Slide
      name="Volume"
      value={sound.volume}
      disabled={!sound.on}
      onslide={(volume) => hear({ volume })}
    />
    <Pick
      name="Voices on the radio"
      value={sound.radio}
      options={yesNo}
      onpick={(radio) => hear({ radio })}
    />
    <Pick
      name="Talk on the radio"
      tip="Hold Y and speak. Loads 36 MB once and asks for the microphone; what you say stays on this computer"
      value={sound.talk}
      options={yesNo}
      onpick={(talk) => hear({ talk })}
    />
  {:else if part === 'flying'}
    <HelpRows help={prefs.help} onchange={(help) => onprefs({ help })} />
  {:else if part === 'controls'}
    <Pick
      name="Fly with"
      value={prefs.mouse}
      options={[
        { id: false, name: 'Keys' },
        { id: true, name: 'Mouse' },
      ]}
      onpick={(mouse) => onprefs({ mouse })}
    />
    <Pick
      name="Arrow keys pull"
      tip="Half way first: hold the key longer, or press it twice, for the rest"
      value={prefs.half}
      options={[
        { id: false, name: 'All the way' },
        { id: true, name: 'Half way first' },
      ]}
      onpick={(half) => onprefs({ half })}
    />
    <p class="note">A controller joins in as soon as one of its buttons is pressed.</p>
    <div class="devices"><Devices /></div>
    <Keys help={prefs.help} mouse={prefs.mouse} />
  {:else if part === 'display'}
    <Pick
      name="Readings outside"
      tip="Tab changes this in flight"
      value={prefs.outside}
      options={steps}
      onpick={(outside) => onprefs({ outside })}
    />
    <Pick
      name="Readings in the cockpit"
      tip="Tab changes this in flight"
      value={prefs.inside}
      options={steps}
      onpick={(inside) => onprefs({ inside })}
    />
    <Pick
      name="Units"
      value={prefs.units}
      options={[
        { id: 'aviation', name: 'Knots and feet' },
        { id: 'metric', name: 'Metric' },
      ]}
      onpick={(units) => onprefs({ units })}
    />
    <Pick
      name="Text size"
      value={prefs.text}
      options={[
        { id: 'normal', name: 'Normal' },
        { id: 'large', name: 'Large' },
        { id: 'larger', name: 'Very large' },
      ]}
      onpick={(text) => onprefs({ text })}
    />
    <Pick
      name="Camera flies between pages"
      value={prefs.moves}
      options={[
        { id: 'full', name: 'Yes' },
        { id: 'less', name: 'No' },
      ]}
      onpick={(moves) => onprefs({ moves })}
    />
    <Pick
      name="Start in the cockpit"
      value={prefs.seat}
      options={yesNo}
      onpick={(seat) => onprefs({ seat })}
    />
    <Slide
      name="Head movement in the seat"
      max={2}
      step={0.1}
      value={view.head}
      onslide={(head) => see({ ...view, head })}
    />
  {:else}
    <Cloud {flying} />
    <Stored {flying} {onchanged} />
    <p class="note">
      Settings are kept in this browser. Pages and maps that were opened work without a connection.
    </p>
  {/if}
</section>
<button type="button" class="go done" data-first onclick={ondone}>Done</button>

<style>
  .done {
    position: absolute;
    bottom: 40px;
    left: 40px;
    width: 150px;
    height: 58px;
    font-size: 22px;
  }
  .devices {
    margin: 0 11px;
    font-size: 15.5px;
  }
</style>
