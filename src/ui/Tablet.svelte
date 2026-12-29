<script lang="ts">
  import { TABLET } from '../render/cockpit/tablet-screen.ts';

  interface Props {
    /** What it shows, in words. */
    label: string;
    /** Shares of its picture, from the upper left corner. */
    ontouch: (x: number, y: number) => void;
    onpush: (x: number, y: number) => void;
    onzoom: (by: number) => void;
    onclose: () => void;
  }
  let { label, ontouch, onpush, onzoom, onclose }: Props = $props();

  let canvas = $state<HTMLCanvasElement>();
  export function show(picture: OffscreenCanvas): void {
    canvas?.getContext('2d')?.drawImage(picture, 0, 0);
  }

  let held: { x: number; y: number; way: number } | null = null;
  function move(e: PointerEvent) {
    if (!held || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const [dx, dy] = [e.clientX - held.x, e.clientY - held.y];
    held = { x: e.clientX, y: e.clientY, way: held.way + Math.hypot(dx, dy) };
    if (held.way > 6) onpush(dx / r.width, dy / r.height);
  }
  function release(e: PointerEvent) {
    const still = held && held.way <= 6;
    held = null;
    if (!still || !canvas) return;
    const r = canvas.getBoundingClientRect();
    ontouch((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  }
</script>

<div class="tablet">
  <canvas
    bind:this={canvas}
    width={TABLET.width}
    height={TABLET.height}
    aria-label={label}
    onpointerdown={(e) => {
      held = { x: e.clientX, y: e.clientY, way: 0 };
      canvas!.setPointerCapture(e.pointerId);
    }}
    onpointermove={move}
    onpointerup={release}
    onpointercancel={() => (held = null)}
    onwheel={(e) => onzoom(Math.sign(e.deltaY))}
  ></canvas>
  <button type="button" onclick={onclose}>Close (9)</button>
</div>

<style>
  .tablet {
    position: absolute;
    right: 34px;
    bottom: 40px;
    z-index: 4;
    width: 610px;
    max-width: calc(100% - 28px);
    padding: 13px 13px 7px;
    border-radius: 24px;
    background: #15191c;
    box-shadow:
      inset 0 0 0 1.5px #ffffff2e,
      0 18px 60px #0b1114b0;
  }
  canvas {
    display: block;
    width: 100%;
    aspect-ratio: 10 / 7;
    border-radius: 11px;
    cursor: pointer;
    touch-action: none;
  }
  button {
    display: block;
    padding: 4px 14px 5px;
    margin: 4px auto 0;
    border-radius: var(--r-item);
    font-size: 14.5px;
  }
  button:hover {
    background: var(--field);
  }
  @media (max-width: 720px) {
    .tablet {
      right: 14px;
      bottom: 14px;
    }
  }
</style>
