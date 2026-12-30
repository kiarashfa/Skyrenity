/** Moves through the interface with arrow keys and controllers. The element with the focus is the one chosen. */

const REACH =
  'a[href], button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex="0"]';

const seen = (e: HTMLElement) =>
  e.tabIndex >= 0 && e.checkVisibility({ visibilityProperty: true, opacityProperty: false });

/** Everything that can be chosen now: an open question or panel covers what is behind it. */
function choices(root: HTMLElement): HTMLElement[] {
  const top = [...root.querySelectorAll<HTMLElement>('[data-layer]')].at(-1) ?? root;
  return [...top.querySelectorAll<HTMLElement>(REACH)].filter(seen);
}

/** Most that a choice loses for not being in line, pixels. */
const LINE = 12;

/** To the closest choice in a direction. */
export function moveFocus(root: HTMLElement, dx: number, dy: number): void {
  const all = choices(root);
  const at = document.activeElement as HTMLElement | null;
  if (!at || !all.includes(at)) {
    (all.find((e) => 'first' in e.dataset) ?? all[0])?.focus();
    return;
  }
  const b = at.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let least = Infinity;
  for (const e of all) {
    if (e === at) continue;
    const r = e.getBoundingClientRect();
    const across = dx !== 0;
    const ahead = across
      ? dx > 0
        ? r.left - b.right
        : b.left - r.right
      : dy > 0
        ? r.top - b.bottom
        : b.top - r.bottom;
    const middle = across
      ? dx * (r.left + r.right - b.left - b.right)
      : dy * (r.top + r.bottom - b.top - b.bottom);
    const size = across ? Math.min(r.width, b.width) : Math.min(r.height, b.height);
    if (middle <= 2 || ahead < -0.45 * size) continue;
    // What lies beside the way costs much. Of what lies on it, the one in line comes first, but a small
    // button at the far end of a row is still closer than the next row.
    const off = across
      ? Math.max(0, r.top - b.bottom, b.top - r.bottom) +
        Math.min(LINE, Math.abs(r.top + r.bottom - b.top - b.bottom) * 0.12)
      : Math.max(0, r.left - b.right, b.left - r.right) +
        Math.min(LINE, Math.abs(r.left - b.left) * 0.12);
    const far = Math.max(0, ahead) + off * 2.4;
    if (far < least) [least, best] = [far, e];
  }
  best?.focus();
  best?.scrollIntoView({ block: 'nearest' });
}

/** Changes a list or a slider by one step. Reports whether there was one. */
function change(e: Element | null, d: number): boolean {
  if (e instanceof HTMLSelectElement) {
    e.selectedIndex = (e.selectedIndex + d + e.options.length) % e.options.length;
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  if (e instanceof HTMLInputElement && e.type === 'range') {
    // A handle that glides in fine steps says how many of them a key goes.
    const many = Number(e.dataset.by ?? 1);
    if (d > 0) e.stepUp(many);
    else e.stepDown(many);
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  return false;
}

const typing = (e: Element | null) =>
  e instanceof HTMLInputElement && (e.type === 'text' || e.type === 'search');

export interface NavOptions {
  root: () => HTMLElement | undefined;
  /** The interface, not the aircraft, has the keys. */
  on: () => boolean;
  /** Keys and sticks belong to a camera; the pad and the buttons of a controller choose. */
  buttons?: () => boolean;
  back: () => void;
}

type Way = 'up' | 'down' | 'left' | 'right';
const WAYS: Record<string, readonly [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};
/** Until a held direction repeats, and between repeats, ms. */
const HOLD = 380;
const AGAIN = 120;

export function navigate(o: NavOptions): () => void {
  const off = new AbortController();
  const hands = (kind: string) => o.root()?.setAttribute('data-hands', kind);

  function go(way: Way): void {
    const root = o.root();
    if (!root) return;
    const [dx, dy] = WAYS[way]!;
    const at = document.activeElement;
    // In a row of lists left and right go from one to the next; the button changes them.
    const row = !!at?.closest('[data-row]') && at instanceof HTMLSelectElement;
    if (dx && !row && root.contains(at) && change(at, dx)) return;
    moveFocus(root, dx, dy);
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (!o.on() || e.ctrlKey || e.metaKey || e.altKey) return;
      const at = document.activeElement;
      if (e.key === 'Escape') {
        e.preventDefault();
        hands('keys');
        o.back();
        return;
      }
      const way = e.key.startsWith('Arrow') ? (e.key.slice(5).toLowerCase() as Way) : null;
      if (!way) return;
      if (typing(at) && (way === 'left' || way === 'right')) return;
      e.preventDefault();
      hands('keys');
      go(way);
    },
    { signal: off.signal },
  );
  window.addEventListener('pointerdown', () => hands('mouse'), { signal: off.signal });

  let frame = 0;
  let held: Record<string, number> = {};
  let first = true;
  const look = (now: number) => {
    frame = requestAnimationFrame(look);
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    const only = o.buttons?.() ?? false;
    if (!pad || (!o.on() && !only)) {
      first = true;
      return;
    }
    const press = (k: number) => pad.buttons[k]?.pressed ?? false;
    const [x = 0, y = 0] = only ? [] : pad.axes;
    const down: Record<string, boolean> = {
      up: press(12) || y < -0.6,
      down: press(13) || y > 0.6,
      left: press(14) || x < -0.6,
      right: press(15) || x > 0.6,
      ok: press(0),
      back: press(1),
    };
    const next: Record<string, number> = {};
    for (const [name, on] of Object.entries(down)) {
      if (!on) continue;
      const due = held[name];
      next[name] = due ?? now + HOLD;
      // What was held before the menu opened does not count.
      if (first || (due !== undefined && (now < due || !(name in WAYS)))) continue;
      if (due !== undefined) next[name] = now + AGAIN;
      hands('pad');
      if (name in WAYS) go(name as Way);
      else if (name === 'back') o.back();
      else {
        const root = o.root();
        const at = document.activeElement as HTMLElement | null;
        if (root && (!at || !root.contains(at))) moveFocus(root, 0, 1);
        else if (!change(at, 1)) at?.click();
      }
    }
    held = next;
    first = false;
  };
  frame = requestAnimationFrame(look);
  return () => {
    off.abort();
    cancelAnimationFrame(frame);
  };
}
