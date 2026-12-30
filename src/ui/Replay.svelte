<script lang="ts">
  import type { ReplayState } from '../app/simulator.ts';
  import { REPLAY_CAMERAS, type ReplayCamera } from '../camera/replay-shots.ts';
  import Choose from './parts/Pick.svelte';

  interface Props {
    replay: ReplayState;
    /** The flight is over: one can only go back, not on. */
    over: boolean;
    onplay: (change: Partial<Pick<ReplayState, 'at' | 'playing' | 'speed' | 'camera'>>) => void;
    /** Fly on from the shown moment. */
    ontake: () => void;
    onphoto: () => void;
    ondone: () => void;
  }
  let { replay, over, onplay, ontake, onphoto, ondone }: Props = $props();

  const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4].map((id) => ({ id, name: `${id}×` }));
  const clock = (s: number) => {
    const t = Math.max(0, Math.round(s));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  const long = $derived(Math.max(1, replay.to - replay.from));
  const share = (t: number) => `${((t - replay.from) / long) * 100}%`;

  // While it runs and nobody moves, only the picture is left.
  let quiet = $state(false);
  let timer = 0;
  function wake() {
    quiet = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => (quiet = true), 3500);
  }
  $effect(() => {
    wake();
    return () => clearTimeout(timer);
  });

  function keys(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    wake();
    const next = (d: number) => {
      const k = REPLAY_CAMERAS.findIndex((c) => c.id === replay.camera);
      const n = REPLAY_CAMERAS.length;
      onplay({ camera: REPLAY_CAMERAS[(k + d + n) % n]!.id });
    };
    if (e.code === 'KeyC') next(e.shiftKey ? -1 : 1);
    else if (e.code === 'Space' && !(e.target as Element).closest?.('button, select')) {
      onplay({ playing: !replay.playing });
      e.preventDefault();
    }
  }
</script>

<svelte:window onpointermove={wake} onkeydown={keys} />

<div class={['bar panel', quiet && replay.playing && 'quiet']} role="group" aria-label="Replay">
  <div class="line">
    <button
      type="button"
      class="play"
      data-first
      aria-label={replay.playing ? 'Stop' : 'Play'}
      onclick={() => onplay({ playing: !replay.playing })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={replay.playing ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 5v14l11-7z'} />
      </svg>
    </button>
    <span class="time">{clock(replay.at - replay.from)}</span>
    <div class="way">
      {#each replay.marks as m (m.at)}
        <i style:left={share(m.at)} title={m.text}></i>
      {/each}
      <input
        type="range"
        min={replay.from}
        max={replay.to}
        step="0.05"
        data-by="20"
        value={replay.at}
        style:--part={share(replay.at)}
        aria-label="Moment of the flight"
        aria-valuetext={clock(replay.at - replay.from)}
        oninput={(e) => onplay({ at: Number(e.currentTarget.value) })}
      />
    </div>
    <span class="time">{clock(long)}</span>
  </div>
  <div class="line" data-row>
    <Choose
      name="Camera"
      value={replay.camera}
      options={REPLAY_CAMERAS}
      onpick={(camera: ReplayCamera) => onplay({ camera })}
    />
    <Choose
      name="Speed"
      value={replay.speed}
      options={SPEEDS}
      onpick={(speed) => onplay({ speed })}
    />
    <span class="gap"></span>
    <button type="button" class="plain" onclick={onphoto}>Take a picture</button>
    <button type="button" class="plain" onclick={ontake}>Fly on from here</button>
    <button type="button" class="plain" onclick={ondone}>{over ? 'Back' : 'Done'}</button>
  </div>
</div>

<style>
  .bar {
    position: absolute;
    right: 40px;
    bottom: 30px;
    left: 40px;
    padding: 10px 16px 11px;
    transition: opacity 0.4s;
  }
  .quiet {
    opacity: 0;
  }
  .bar:focus-within:has(:focus-visible) {
    opacity: 1;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    align-items: center;
  }
  .gap {
    flex: 1;
  }
  .play {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--amber);
    color: var(--on-amber);
  }
  .play svg {
    width: 24px;
    margin: 0 auto;
    fill: currentcolor;
  }
  .time {
    min-width: 44px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .way {
    position: relative;
    flex: 1;
    min-width: 160px;
  }
  .way i {
    position: absolute;
    top: 1px;
    width: 2px;
    height: 9px;
    background: var(--amber);
  }
  .way input {
    display: block;
    width: 100%;
    height: 40px;
    margin: 0;
    background:
      linear-gradient(var(--cream), var(--cream)) left / var(--part) 4px no-repeat,
      linear-gradient(#fff8ec45, #fff8ec45) left / 100% 4px no-repeat;
    cursor: pointer;
    appearance: none;
  }
  .way input::-webkit-slider-thumb {
    width: 12px;
    height: 22px;
    border-radius: 4px;
    background: var(--cream);
    appearance: none;
  }
  .way input::-moz-range-thumb {
    width: 12px;
    height: 22px;
    border: 0;
    border-radius: 4px;
    background: var(--cream);
  }
</style>
