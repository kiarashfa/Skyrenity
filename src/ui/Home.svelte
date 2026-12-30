<script lang="ts">
  interface Props {
    base: string;
    live: boolean;
    /** Share of the map that is here, 0 to 1. */
    share: number;
    /** Somebody wants to fly, but the map is still on its way. */
    waiting: boolean;
    /** What the school and the challenges say about themselves. */
    school: string;
    challenges: string;
    logbook: string;
    /** Said instead of what the settings are for, when something there needs a click. */
    settings: string | null;
    /** A flight that waits to go on, in words. */
    kept: string | null;
    onkept: () => void;
    onlogbook: () => void;
    onfly: () => void;
    onschool: () => void;
    onchallenges: () => void;
    onsettings: () => void;
  }
  let {
    base,
    live,
    share,
    waiting,
    school,
    challenges,
    logbook,
    settings,
    kept,
    onkept,
    onlogbook,
    onfly,
    onschool,
    onchallenges,
    onsettings,
  }: Props = $props();

  type Name =
    'fly' | 'kept' | 'school' | 'challenges' | 'logbook' | 'settings' | 'handbook' | 'about';
  const TEXTS: Record<Name, string> = $derived({
    fly: 'Anywhere around San Francisco Bay, any hour, any weather',
    kept: kept ?? '',
    school,
    challenges,
    logbook,
    settings: settings ?? 'Picture, sound, controls and help from the co-pilot',
    handbook: 'Your first flight, all controls, and how things work',
    about: 'Where the maps come from, and what is stored',
  });
  let over = $state<Name>('fly');
  const pick = (k: Name) => ({
    onpointerenter: () => (over = k),
    onfocus: () => (over = k),
  });

  const go = (then: () => void) => (e: MouseEvent) => {
    // A new tab or window opens the page of its own.
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    then();
  };
</script>

<div class="home">
  <h1>Skyrenity</h1>
  <nav aria-label="Main">
    <a
      class={['first', over === 'fly' && 'on']}
      href={`${base}fly/`}
      data-first
      onclick={go(onfly)}
      {...pick('fly')}>Free flight</a
    >
    {#if kept}
      <button
        type="button"
        class={[over === 'kept' && 'on']}
        disabled={!live}
        onclick={onkept}
        {...pick('kept')}>Go on flying</button
      >
    {/if}
    <a
      class={[over === 'school' && 'on']}
      href={`${base}school/`}
      onclick={go(onschool)}
      {...pick('school')}>Flight School</a
    >
    <a
      class={[over === 'challenges' && 'on']}
      href={`${base}challenges/`}
      onclick={go(onchallenges)}
      {...pick('challenges')}>Challenges</a
    >
    <a
      class={[over === 'logbook' && 'on']}
      href={`${base}logbook/`}
      onclick={go(onlogbook)}
      {...pick('logbook')}>Logbook</a
    >
    <button
      type="button"
      class={[over === 'settings' && 'on']}
      disabled={!live}
      onclick={onsettings}
      {...pick('settings')}
    >
      Settings
    </button>
    <a href={`${base}handbook/`} class={[over === 'handbook' && 'on']} {...pick('handbook')}
      >Handbook</a
    >
    <a href={`${base}about/`} class={[over === 'about' && 'on']} {...pick('about')}>About</a>
  </nav>
  <p class="text">{TEXTS[over]}</p>
  <p class="computer">Flying needs a computer with a keyboard, and Chrome or Edge.</p>
  <p class="names">Not affiliated with any airline or aircraft maker</p>
  <p class={['map', share >= 1 && 'here']} class:waiting role="status">
    <i style:--part={share}></i>
    {share < 1 ? 'Getting the map ready' : ''}
  </p>
</div>

<style>
  .home {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(90deg, #0b1114b0, #0b111400 46%),
      linear-gradient(0deg, #0b111480, #0b111400 24%);
    text-shadow: 0 1px 8px #0b111480;
  }
  h1 {
    position: absolute;
    top: 44px;
    left: 64px;
    font-size: 25px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  nav {
    position: absolute;
    bottom: 126px;
    left: 64px;
    display: grid;
    justify-items: start;
  }
  nav a,
  nav button {
    position: relative;
    padding: 9px 26px 10px 0;
    color: var(--soft);
    font-size: 23px;
    font-weight: 500;
    line-height: 1.25;
    letter-spacing: -0.005em;
    text-align: left;
    text-decoration: none;
    transition:
      color 0.2s,
      padding 0.28s cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  nav .first {
    margin-bottom: 6px;
    font-size: 40px;
    letter-spacing: -0.022em;
  }
  /* The one that is chosen moves aside for a fine line. */
  nav a::before,
  nav button::before {
    position: absolute;
    top: 50%;
    left: 0;
    width: 22px;
    height: 1.5px;
    background: var(--amber);
    content: '';
    transform: scaleX(0);
    transform-origin: left;
    transition: transform 0.28s cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  nav .on {
    padding-right: 0;
    padding-left: 34px;
    color: var(--cream);
  }
  nav .on::before {
    transform: none;
  }
  nav a:focus-visible,
  nav button:focus-visible {
    outline: none;
  }
  .text {
    position: absolute;
    bottom: 70px;
    left: 64px;
    font-size: 17px;
  }
  .names {
    position: absolute;
    right: 24px;
    bottom: 16px;
    margin: 0;
    font-size: 13px;
    opacity: 0.75;
  }
  .computer {
    display: none;
    position: absolute;
    right: 24px;
    bottom: 24px;
    left: 24px;
  }
  .map {
    position: absolute;
    top: 50px;
    right: 64px;
    display: flex;
    gap: 12px;
    align-items: center;
    font-size: 15px;
    transition: opacity 0.8s;
  }
  .map i {
    width: 74px;
    height: 2px;
    background: linear-gradient(90deg, var(--amber) calc(var(--part) * 100%), #fff8ec50 0);
  }
  .map.here {
    opacity: 0;
  }
  .map.waiting {
    color: var(--amber);
  }
  @media (max-width: 720px) {
    h1 {
      left: 24px;
    }
    nav,
    .text {
      right: 24px;
      left: 24px;
    }
    .computer {
      display: block;
    }
    .names {
      right: auto;
      bottom: 4px;
      left: 24px;
      font-size: 12px;
    }
    .map {
      top: 96px;
      right: auto;
      left: 24px;
    }
  }
</style>
