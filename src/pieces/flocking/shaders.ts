// GLSL for the flocking piece: trail segments, agent marks, the trail fade
// and the compositor. Positions arrive in world units (one unit tall, aspect
// units wide) through a per-instance buffer, one instance per agent:
//   aSeg   (prevX, prevY, x, y)
//   aInfo  (colour slot, speed / max speed, brightness weight, width scale)
// Colour slots 0-2 are the species, 3 is the predators.

import { GLSL_PRECISION as HEADER } from '../../gl/gl';
import { MAX_OBSTACLES } from './settings';

export const COLOR_SLOTS = 4;

const AGENT_COLOR = /* glsl */ `
uniform vec3 uColor[${COLOR_SLOTS}];
uniform vec3 uAccent[${COLOR_SLOTS}];
uniform float uSpeedTint;

vec3 agentColor(int slot, float speed) {
  float t = smoothstep(0.35, 1.0, speed) * uSpeedTint;
  return mix(uColor[slot], uAccent[slot], t);
}
`;

/**
 * Each agent's latest step as an anti-aliased, butt-ended segment, so
 * consecutive segments tile its path and brightness follows path length.
 */
export const SEGMENT_VS = HEADER + AGENT_COLOR + /* glsl */ `
layout(location = 0) in vec4 aSeg;
layout(location = 1) in vec4 aInfo;
uniform vec2 uWorld;       // world size (w, 1)
uniform vec2 uViewport;    // target size in pixels
uniform float uHalfWidth;  // pixels
uniform float uMaxSegment; // pixels; longer jumps are hidden
out vec2 vPix;
flat out vec2 vA;
flat out vec2 vB;
flat out vec4 vColor;
flat out float vHalfWidth;

void main() {
  vec2 A = aSeg.xy / uWorld * uViewport;
  vec2 B = aSeg.zw / uWorld * uViewport;
  vec2 d = B - A;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float hw = uHalfWidth * aInfo.w;
  float R = hw + 1.0;
  int v = gl_VertexID;
  // two triangles (0,1,2) (2,1,3) over corners s in {0,1}, t in {-1,1}
  int corner = v < 3 ? v : (v == 3 ? 2 : (v == 4 ? 1 : 3));
  float s = float(corner & 1);
  float t = (corner & 2) == 0 ? -1.0 : 1.0;
  vec2 P = mix(A, B, s) + n * t * R;
  float alpha = aInfo.z;
  if (len > uMaxSegment || len < 1e-4) alpha = 0.0;
  vColor = vec4(agentColor(int(aInfo.x), aInfo.y), alpha);
  vPix = P;
  vA = A;
  vB = B;
  vHalfWidth = hw;
  gl_Position = vec4(P / uViewport * 2.0 - 1.0, 0.0, 1.0);
}`;

export const SEGMENT_FS = HEADER + /* glsl */ `
uniform float uSoftness;
uniform float uOpacity;
in vec2 vPix;
flat in vec2 vA;
flat in vec2 vB;
flat in vec4 vColor;
flat in float vHalfWidth;
out vec4 outColor;

void main() {
  if (vColor.a <= 0.0) discard;
  vec2 ab = vB - vA;
  float l2 = dot(ab, ab);
  float dist = abs(dot(vPix - vA, vec2(-ab.y, ab.x))) / sqrt(l2);
  // Sub-pixel lines keep a one-pixel footprint and lose intensity instead.
  float w = max(vHalfWidth, 0.5);
  float thin = vHalfWidth / w;
  float crisp = clamp(w + 0.5 - dist, 0.0, 1.0);
  float soft = exp(-2.5 * (dist * dist) / (w * w + 0.25));
  float a = mix(crisp, soft, uSoftness) * thin * vColor.a * uOpacity;
  if (a <= 0.0) discard;
  outColor = vec4(vColor.rgb * a, a);
}`;

/** Agent marks: a soft head stretched a little along the direction of flight. */
export const MARK_VS = HEADER + AGENT_COLOR + /* glsl */ `
layout(location = 0) in vec4 aSeg;
layout(location = 1) in vec4 aInfo;
uniform vec2 uWorld;
uniform vec2 uViewport;
uniform float uSize;   // radius in pixels
out vec2 vLocal;
flat out vec3 vColor;

void main() {
  vec2 A = aSeg.xy / uWorld * uViewport;
  vec2 B = aSeg.zw / uWorld * uViewport;
  vec2 d = B - A;
  float len = length(d);
  vec2 dir = len > 1e-4 && len < 200.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  int v = gl_VertexID;
  int corner = v < 3 ? v : (v == 3 ? 2 : (v == 4 ? 1 : 3));
  vec2 q = vec2(float(corner & 1) * 2.0 - 1.0, (corner & 2) == 0 ? -1.0 : 1.0);
  float r = uSize * aInfo.w + 0.75;
  // 1.8x longer than wide, the head at B
  vec2 P = B + dir * (q.x * r * 1.8 - r * 0.6) + n * q.y * r;
  vLocal = vec2(q.x * 1.8 - 0.6, q.y);
  vColor = agentColor(int(aInfo.x), aInfo.y) * aInfo.z;
  gl_Position = vec4(P / uViewport * 2.0 - 1.0, 0.0, 1.0);
}`;

export const MARK_FS = HEADER + /* glsl */ `
in vec2 vLocal;
flat in vec3 vColor;
out vec4 outColor;
void main() {
  // teardrop: round at the head, tapering toward the tail
  vec2 p = vLocal;
  float taper = p.x < 0.0 ? 1.0 + p.x * 0.35 : 1.0;
  float d = length(vec2(p.x / 1.3, p.y / max(taper, 0.2)));
  float a = exp(-3.0 * d * d) * smoothstep(1.2, 0.8, d);
  outColor = vec4(vColor * a, a);
}`;

/** Exponential fade of the trail buffer, with a small floor so faint residue clears to true black. */
export const TRAIL_FADE = HEADER + /* glsl */ `
uniform sampler2D uTrail;
uniform float uFade;
uniform float uFloor;
out vec4 outColor;
void main() {
  outColor = max(texelFetch(uTrail, ivec2(gl_FragCoord.xy), 0) * uFade - uFloor, vec4(0.0));
}`;

/**
 * Background, obstacles, trails and agent marks. The second output collects
 * the share of each that feeds the bloom.
 *   trail blend 0 add, 1 screen, 2 normal
 */
export const COMPOSITE = HEADER + /* glsl */ `
uniform sampler2D uTrail;
uniform sampler2D uMarks;
uniform vec2 uViewport;
uniform vec2 uWorld;
uniform vec3 uBackground;
uniform vec3 uBackgroundGlow;
uniform float uTrailIntensity;
uniform float uTrailContrast;
uniform float uTrailGlow;
uniform int uTrailBlend;
uniform float uMarkOpacity;
uniform float uMarkGlow;
uniform vec3 uObstacles[${MAX_OBSTACLES}];  // x, y, r in world units
uniform int uObstacleCount;
uniform vec3 uObstacleColor;
uniform float uObstacleOpacity;
in vec2 vUv;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oGlow;

void main() {
  vec2 p = (vUv - vec2(0.42, 0.55)) * vec2(uViewport.x / uViewport.y, 1.0);
  vec3 base = mix(uBackgroundGlow, uBackground, smoothstep(0.0, 0.95, length(p)));
  vec3 glow = vec3(0.0);

  if (uObstacleOpacity > 0.0) {
    vec2 w = vUv * uWorld;
    float px = 1.0 / uViewport.y;
    for (int i = 0; i < uObstacleCount; i++) {
      vec3 o = uObstacles[i];
      vec2 rel = w - o.xy;
      float d = length(rel) - o.z;
      float fill = 1.0 - smoothstep(-px, px, d);
      // Lit a little from the upper left, with a fine rim and a faint halo.
      float shade = 0.55 + 0.45 * clamp(dot(normalize(rel + 1e-6), vec2(-0.6, 0.8)) * 0.5 + 0.5, 0.0, 1.0);
      float rim = exp(-abs(d) / (1.6 * px));
      float halo = exp(-max(d, 0.0) / (0.25 * o.z + 4.0 * px)) * (1.0 - fill);
      base = mix(base, uObstacleColor * 0.16 * shade, fill * uObstacleOpacity);
      vec3 light = uObstacleColor * (rim * 0.22 + halo * 0.05) * uObstacleOpacity;
      base += light;
      glow += light * 0.5;
    }
  }

  vec4 t = max(texture(uTrail, vUv), 0.0);
  if (t.a > 1e-6) {
    // The contrast exponent sinks faint, old strands into the background so
    // the freshest strokes read clearly against the dark.
    float A = pow(1.0 - exp(-t.a * uTrailIntensity), uTrailContrast);
    vec3 P = t.rgb / t.a * A;
    if (uTrailBlend == 0) base += P;
    else if (uTrailBlend == 1) base += P * (1.0 - clamp(base, 0.0, 1.0));
    else base = base * (1.0 - A) + P;
    glow += P * uTrailGlow;
  }

  vec3 m = max(texture(uMarks, vUv).rgb, 0.0) * uMarkOpacity;
  base += m;
  glow += m * uMarkGlow;

  oColor = vec4(base, 1.0);
  oGlow = vec4(glow, 1.0);
}`;
