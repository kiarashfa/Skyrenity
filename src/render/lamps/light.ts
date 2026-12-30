/** Pixels along the edge of the maps of light. They are layers of the texture that holds the roads. */
export const LAMP_PIXELS = 2048;
export const LAMP_LAYER = 2;
/** Two maps in use, and one that the next map is drawn into. */
export const LAMP_LAYERS = 3;

/**
 * Light of all lamps around, read from two maps drawn from above. `up` is the height above the ground, m: roofs
 * and wings lie above the lamps. Pictures that have `uRoads` already define LAMPS_IN_ROADS.
 */
export const GLSL_LAMPS = /* glsl */ `
#ifdef LAMPS_IN_ROADS
#define uLampMap uRoads
#else
uniform mediump sampler2DArray uLampMap;
#endif
/** Middle of the fine and of the wide map from the camera, m. */
uniform vec4 uLampAt;
/** Edge length of both, m. */
uniform vec2 uLampSize;
/** Layers that hold them now. */
uniform vec2 uLampLayer;
/** Light of an avenue; nothing by day. */
uniform float uLampPower;
/** Share of homes and of offices with lit windows, and how bright those are. */
uniform vec3 uWindows;
/** Landing light of the own aircraft: place from the camera and strength, direction. */
uniform vec4 uBeamAt;
uniform vec3 uBeamWay;
/** Light in the maps, and in the last channel what things on an apron hold back from the ground below them. */
vec4 lampMap(vec3 p) {
  vec2 q = (p.xz - uLampAt.xy) / uLampSize.x;
  vec2 r = (p.xz - uLampAt.zw) / uLampSize.y;
  float edge = max(abs(q.x), abs(q.y));
  float rim = max(abs(r.x), abs(r.y));
  vec4 c = vec4(0.0);
  if (edge < 0.49) c = textureLod(uLampMap, vec3(q + 0.5, uLampLayer.x), 0.0);
  if (edge > 0.42 && rim < 0.49) {
    vec4 far = textureLod(uLampMap, vec3(r + 0.5, uLampLayer.y), 0.0) * (1.0 - smoothstep(0.40, 0.49, rim));
    c = mix(c, far, smoothstep(0.42, 0.49, edge));
  }
  return c;
}
vec3 lampLight(vec3 p, float up) {
  if (uLampPower <= 0.0 || up > 13.0) return vec3(0.0);
  return lampMap(p).rgb * 2.0 * uLampPower * (1.0 - smoothstep(4.0, 13.0, up));
}
/** The same for the ground, which lies in the shade of what stands on it. */
vec3 lampGround(vec3 p) {
  if (uLampPower <= 0.0) return vec3(0.0);
  vec4 c = lampMap(p);
  return c.rgb * 2.0 * uLampPower * (1.0 - 0.8 * min(c.a, 1.0));
}
vec3 beamLight(vec3 p, vec3 n) {
  if (uBeamAt.w <= 0.0) return vec3(0.0);
  vec3 to = uBeamAt.xyz - p;
  float way2 = dot(to, to);
  to /= sqrt(way2);
  float c = dot(-to, uBeamWay);
  if (c < 0.86) return vec3(0.0);
  // A narrow bright middle that fades without an edge, and a wide faint rim.
  float in_ = max(c - 0.90, 0.0) * 10.0;
  float cone = in_ * in_ * in_ * in_ + 0.02 * smoothstep(0.86, 0.97, c);
  return vec3(1.0, 0.93, 0.80) * uBeamAt.w * min(cone * 5600.0 / (way2 + 60.0), 6.0) * max(dot(n, to), 0.0);
}
`;

/** For vertex shaders: how much light the towns around a place send up, from the camera to the east and south, m. */
export const GLSL_TOWN = /* glsl */ `
uniform sampler2D uTown;
/** Where the camera is in it, one over its length, and how bright it is. */
uniform vec4 uTownAt;
out float vTown;
float townAround(vec2 at) {
  return uTownAt.w > 0.0 ? textureLod(uTown, (uTownAt.xy + at) * uTownAt.z + 0.5, 0.0).r * uTownAt.w : 0.0;
}
`;

/** Walls above the lamps are not black in a town: thousands of lamps and windows light them, less the higher they are. */
export const GLSL_TOWN_WALLS = /* glsl */ `
vec3 townOnWalls(float town, float up, float level) {
  return vec3(1.0, 0.70, 0.42) * town * 0.26 * (0.30 + 0.70 * exp(-max(up, 0.0) / 55.0)) * (0.75 - 0.35 * level);
}
`;
