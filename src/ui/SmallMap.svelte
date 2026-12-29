<script lang="ts" module>
  import { REGION, REGION_FILES } from '../data/map/index.ts';
  import { DEG } from '../sim/math/geo.ts';
  import { latToV } from '../sim/math/mercator.ts';

  /** Pixels of the picture along one side, and how many of them one pixel of the map shows. */
  const SIDE = 3072;
  const ZOOM = 0.9;
  let picture: Promise<ImageBitmap> | null = null;
  const load = (base: string) =>
    (picture ??= fetch(`${base}${REGION_FILES}land.avif`)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b, { resizeWidth: SIDE, resizeHeight: SIDE })));
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import type { Gauge, HudState } from '../app/simulator.ts';

  let { base, hud }: { base: string; hud: HudState } = $props();
  const SIZE = 180;
  let canvas = $state<HTMLCanvasElement>();
  let land: ImageBitmap | null = null;

  /** Turns the map so that the way ahead is up. */
  export function move(g: Gauge): void {
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen || !land) return;
    const k = canvas.width / SIZE;
    const u = (hud.lonDeg * DEG - REGION.west) / (REGION.east - REGION.west);
    const v = (REGION.north - latToV(hud.latDeg * DEG)) / (REGION.north - REGION.south);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = '#0f2433';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.translate(canvas.width / 2, canvas.height * 0.58);
    pen.rotate(-(g.headingDeg + hud.northDeg) * DEG);
    pen.scale(k / ZOOM, k / ZOOM);
    pen.drawImage(land, -u * SIDE, -v * SIDE);
    drawWay(pen, u, v);
  }

  /** The plan as a line; what is flown now stands out. */
  function drawWay(pen: CanvasRenderingContext2D, u: number, v: number) {
    const { route } = hud;
    if (!route || route.next === null) return;
    const at = (p: { lat: number; lon: number }): [number, number] => [
      ((p.lon * DEG - REGION.west) / (REGION.east - REGION.west) - u) * SIDE,
      ((REGION.north - latToV(p.lat * DEG)) / (REGION.north - REGION.south) - v) * SIDE,
    ];
    pen.lineJoin = 'round';
    pen.lineCap = 'round';
    for (let k = route.places.length - 1; k >= route.next; k--) {
      const before = k === route.next ? route.from : route.places[k - 1];
      if (!before) continue;
      for (const [ink, wide] of [
        ['#1c1508', 5.5],
        [k === route.next ? '#ffcf87' : '#fff8ec', 3],
      ] as const) {
        pen.strokeStyle = ink;
        pen.lineWidth = wide * ZOOM;
        pen.beginPath();
        pen.moveTo(...at(before));
        pen.lineTo(...at(route.places[k]!));
        pen.stroke();
      }
    }
  }

  onMount(() => {
    void load(base).then(
      (p) => (land = p),
      // Another try the next time the map is opened.
      () => (picture = null),
    );
  });
</script>

<div class={['small', hud.dark && 'dark']}>
  <canvas bind:this={canvas} width={SIZE * 2} height={SIZE * 2} aria-hidden="true"></canvas>
  <svg viewBox="-16 -16 32 32" aria-hidden="true">
    <path
      d="M0-13c1.3 0 2 2 2 4.5v3.5l12 2.5v3L2 1l-.5 7 4 1.8V12L0 11l-5.5 1V9.8L-1.5 8-2 1-14 .5v-3L-2-5v-3.5C-2-11-1.3-13 0-13z"
    />
  </svg>
</div>

<style>
  .small {
    position: relative;
    width: 180px;
    height: 180px;
    overflow: hidden;
    border-radius: 50%;
    box-shadow:
      0 0 0 2px var(--cream),
      0 10px 34px #0b111480;
  }
  canvas {
    width: 100%;
    height: 100%;
  }
  .dark canvas {
    filter: brightness(0.5) saturate(0.8);
  }
  svg {
    position: absolute;
    top: 58%;
    left: 50%;
    width: 30px;
    fill: var(--cream);
    stroke: #1c1508;
    stroke-width: 0.7;
    translate: -50% -50%;
  }
</style>
