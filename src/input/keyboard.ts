/** Keys that move the aircraft and the view, smoothed so that they build up and release. */
export class Keyboard {
  readonly value = { pitch: 0, bank: 0 };
  readonly look = { x: 0, y: 0 };
  private readonly down = new Set<string>();
  private dragging = false;
  private readonly off = new AbortController();

  constructor(
    target: HTMLElement,
    private readonly onKey: (code: string) => void,
  ) {
    const on = { signal: this.off.signal };
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
        if (!e.repeat) this.onKey(e.code);
        this.down.add(e.code);
      },
      on,
    );
    window.addEventListener('keyup', (e) => this.down.delete(e.code), on);
    window.addEventListener('blur', () => this.down.clear(), on);
    target.addEventListener(
      'pointerdown',
      (e) => {
        this.dragging = true;
        target.setPointerCapture(e.pointerId);
      },
      on,
    );
    target.addEventListener('pointerup', () => (this.dragging = false), on);
    target.addEventListener(
      'pointermove',
      (e) => {
        if (!this.dragging) return;
        this.look.x = Math.max(-2.6, Math.min(2.6, this.look.x - e.movementX * 0.003));
        this.look.y = Math.max(-1.2, Math.min(1.2, this.look.y - e.movementY * 0.003));
      },
      on,
    );
    target.addEventListener('dblclick', () => (this.look.x = this.look.y = 0), on);
  }

  update(dt: number): void {
    const held = (...codes: string[]) => (codes.some((c) => this.down.has(c)) ? 1 : 0);
    const pitch = held('ArrowDown', 'KeyS') - held('ArrowUp', 'KeyW');
    const bank = held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA');
    const k = Math.min(1, dt * 4);
    this.value.pitch += (pitch - this.value.pitch) * k;
    this.value.bank += (bank - this.value.bank) * k;
  }

  dispose(): void {
    this.off.abort();
  }
}
