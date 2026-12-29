import * as THREE from 'three';

/** What gives or gets light at night: round gauges with their radius, and lit boxes with their size. */
export interface PanelPlaces {
  gauges: Record<string, [number, number, number]>;
  boxes: Record<string, [number, number, number, number]>;
}

/** How bright each group of lamps is, 0 to 1. */
export interface PanelLamps {
  /** Red lamps under the shield and one above the pilots. */
  flood: number;
  /** Small white lamps at the edge of every round gauge. */
  posts: number;
  /** Lamps inside the radios, the square gauges and the compass. */
  inside: number;
}

/** Part of the panel that the picture covers: left, low, width and height, m. */
const AREA = [-0.56, -0.6, 1.12, 0.84] as const;
const [WIDE, TALL] = [280, 210];
/** Across the panel, and how high the lamps hang. */
const FLOOD_LAMPS = [-0.42, -0.24, -0.06, 0.13];
const FLOOD_AT = 0.205;

/** Light of each group on the plane of the panel, 0 to 1. */
export function panelLight(places: PanelPlaces, x: number, y: number): [number, number, number] {
  const soft = (dx: number, dy: number, size: number) =>
    (1 + (dx * dx + dy * dy) / (size * size)) ** -1.5;
  let flood = 0.24;
  for (const lamp of FLOOD_LAMPS) flood += 0.62 * soft((x - lamp) * 0.8, y - FLOOD_AT, 0.115);
  let posts = 0;
  for (const [gx, gy, r] of Object.values(places.gauges)) {
    // A cap keeps the light of a post from going up, into the eyes.
    const [dx, dy] = [x - gx, y - (gy + Math.max(1.3 * r, r + 0.0075))];
    const down = 1 / (1 + Math.exp((dy - r * 0.05) / (r * 0.09)));
    posts += soft(dx, dy, r * 1.15) * (0.06 + 0.94 * down);
  }
  let inside = 0;
  for (const [bx, by, w, h] of Object.values(places.boxes)) {
    const [dx, dy] = [Math.abs(x - bx) - w / 2, Math.abs(y - by) - h / 2];
    inside = Math.max(inside, 1 - Math.max(0, dx, dy) / 0.003);
  }
  const share = (v: number) => Math.max(0, Math.min(1, v));
  return [share(flood), share(posts), share(inside)];
}

/** Draws the light of all groups once: red the flood, green the posts, blue the inner lamps. */
export function drawPanelLight(places: PanelPlaces): THREE.DataTexture {
  const data = new Uint8Array(WIDE * TALL * 4);
  for (let j = 0; j < TALL; j++) {
    for (let i = 0; i < WIDE; i++) {
      const x = AREA[0] + ((i + 0.5) / WIDE) * AREA[2];
      const y = AREA[1] + ((j + 0.5) / TALL) * AREA[3];
      const light = panelLight(places, x, y);
      data.set([...light.map((v) => Math.round(v * 255)), 255], (j * WIDE + i) * 4);
    }
  }
  const t = new THREE.DataTexture(data, WIDE, TALL);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const f = (v: number) => v.toFixed(3);

/** `uLamps` holds the three groups, already dimmed; all zero by day. */
export const GLSL_PANEL_LIGHT = /* glsl */ `
uniform sampler2D uPanelLight;
uniform vec3 uLamps;
const vec3 FLOOD_COLOR = vec3(1.0, 0.085, 0.030);
const vec3 POST_COLOR = vec3(1.0, 0.70, 0.40);
const vec3 INSIDE_COLOR = vec3(1.0, 0.56, 0.25);
/** Light on a spot of the cabin. \`printed\` is 1 for faces and labels, which the inner lamps reach. */
vec3 panelLamps(vec3 p, vec3 n, float printed) {
  vec3 l = texture(uPanelLight, (p.xy - vec2(${f(AREA[0])}, ${f(AREA[1])})) / vec2(${f(AREA[2])}, ${f(AREA[3])})).rgb;
  // It fades toward the pilot, and nothing gets through the panel.
  float away = p.z - 1.93;
  float near = 1.0 / (1.0 + away * away * 60.0) * step(1.86, p.z);
  // The flood comes from above, the posts graze along the panel.
  vec3 light = FLOOD_COLOR * uLamps.x * l.r * near * (0.55 + 0.45 * n.y + 0.25 * max(n.z, 0.0));
  light += POST_COLOR * uLamps.y * l.g * max(0.0, 1.0 - away * 14.0) * step(1.86, p.z) * (0.45 + 0.55 * max(n.y, max(n.z, 0.0)));
  light += INSIDE_COLOR * uLamps.z * l.b * printed;
  // One red lamp above the pilots.
  vec3 to = vec3(0.0, 0.52, 2.55) - p;
  float d2 = dot(to, to);
  return light + FLOOD_COLOR * uLamps.x * 0.055 * max(dot(n, to), 0.0) / (sqrt(d2) * (0.12 + d2));
}
`;
