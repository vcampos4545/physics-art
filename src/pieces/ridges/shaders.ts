import { GLSL_PRECISION as PRECISION } from '../../gl/gl';
import { MAX_OCTAVES } from './settings';
import { PULSE_LENGTH } from './terrain';

/** Points beyond each screen edge, so strokes run off it cleanly. */
export const GUARD = 1;

/** One texel per point of every line: height, tone, pulse, drift. Mirrors sampleTerrain in terrain.ts. */
export const HEIGHT_FS = PRECISION + /* glsl */ `
precision highp usampler2D;
uniform usampler2D uPerm;
uniform sampler2D uRows;
uniform vec3 uOctave[${MAX_OCTAVES}];
uniform vec3 uWarpX, uWarpZ, uDrift, uCourse;
uniform int uOctaves;
uniform float uCols, uAspect, uLens, uCameraX;
uniform float uScale, uRoughness, uRidge, uPeaks, uAmplitude, uValley, uValleyWidth, uWarp;
uniform float uWind, uPulse, uPulsePhase;
out vec4 outColor;

int perm(int i) { return int(texelFetch(uPerm, ivec2(i, 0), 0).r); }
float grad(int h, vec3 p) {
  int k = h & 15;
  float u = k < 8 ? p.x : p.y;
  float v = k < 4 ? p.y : (k == 12 || k == 14 ? p.x : p.z);
  return ((k & 1) == 0 ? u : -u) + ((k & 2) == 0 ? v : -v);
}
float noise(vec3 p) {
  vec3 f = floor(p);
  ivec3 c = ivec3(f) & 255;
  p -= f;
  vec3 w = p * p * p * (p * (p * 6.0 - 15.0) + 10.0);
  int A = perm(c.x) + c.y, AA = perm(A) + c.z, AB = perm(A + 1) + c.z;
  int B = perm(c.x + 1) + c.y, BA = perm(B) + c.z, BB = perm(B + 1) + c.z;
  return mix(
    mix(mix(grad(perm(AA), p), grad(perm(BA), p - vec3(1, 0, 0)), w.x),
        mix(grad(perm(AB), p - vec3(0, 1, 0)), grad(perm(BB), p - vec3(1, 1, 0)), w.x), w.y),
    mix(mix(grad(perm(AA + 1), p - vec3(0, 0, 1)), grad(perm(BA + 1), p - vec3(1, 0, 1)), w.x),
        mix(grad(perm(AB + 1), p - vec3(0, 1, 1)), grad(perm(BB + 1), p - vec3(1, 1, 1)), w.x), w.y),
    w.z);
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 row = texelFetch(uRows, ivec2(at.y, 0), 0);
  float z = row.x, zn = row.y, rise = row.z;
  float stepX = uAspect / (uCols - 1.0 - 2.0 * float(${GUARD})) * z / uLens;
  float x = uCameraX + (float(at.x) - 0.5 * (uCols - 1.0)) * stepX;

  float u = x * uScale;
  vec2 p = vec2(u, zn);
  float warp = uWarp * (0.3 + 0.7 * uWind);
  p.x += warp * noise(vec3(u * 0.5, zn * 0.5, 0.0) + uWarpX);
  p.y += 0.6 * warp * noise(vec3(u * 0.5, zn * 0.5, 0.0) + uWarpZ);
  p.x += 0.5 * uWind * noise(vec3(p, 0.0) + uOctave[0]);

  float sum = 0.0, power = 0.0, amp = 1.0, freq = 1.0;
  for (int o = 0; o < uOctaves; o++) {
    float v = noise(vec3(p * freq, 0.0) + uOctave[o]);
    float sharp = 0.5 - 1.8 * sqrt(v * v + 0.0006);
    float band = 1.0 - smoothstep(0.18, 0.45, freq * stepX * uScale);
    float detail = o == 0 ? 1.0 : mix(1.0, clamp(0.3 + 1.2 * sum / sqrt(power) + 0.5, 0.15, 1.4), 0.65);
    sum += amp * band * detail * mix(v, sharp, uRidge);
    power += amp * amp;
    amp *= uRoughness;
    freq *= 2.0;
  }
  float raw = 0.45 + 1.05 * sum / sqrt(power);
  float tone = pow(0.5 * (raw + sqrt(raw * raw + 0.01)), uPeaks);

  float course = 2.2 * uValleyWidth * noise(vec3(0.0, zn * 0.25, 0.0) + uCourse);
  float c = (x - course) / uValleyWidth;
  float open = 1.15 * c * c / (0.6 + c * c);
  tone *= uValley >= 0.0 ? mix(1.0, open, uValley) : mix(1.0, exp(-c * c), -uValley);

  float drift = clamp(0.5 + 0.9 * noise(vec3(u * 0.5, zn * 0.5, 0.0) + uDrift), 0.0, 1.0);
  float phase = uPulsePhase + (z + 0.04 * x * x / (1.0 + 0.1 * abs(x))) / ${PULSE_LENGTH.toFixed(1)} + 0.25 * (drift - 0.5);
  float pulse = pow(0.5 + 0.5 * cos(6.283185307 * phase), 14.0);
  float height = (uAmplitude * tone + 0.28 * uAmplitude * uPulse * pulse) * rise;
  outColor = vec4(height, tone, pulse * uPulse, drift);
}`;

/** The sky's own light, shared by the sky pass and the haze on the ridges. */
const SKY = /* glsl */ `
uniform vec3 uSkyTop, uSkyLow, uGlow, uBodyColor;
uniform vec3 uBody;        // centre x, y and radius, in screen heights
uniform int uBodyKind;     // 0 none, 1 moon, 2 sun, 3 eclipse
uniform float uSkyline;     // where the farthest land meets the sky
uniform float uHorizonLight;

vec3 skyLight(vec2 p) {
  float up = p.y - uSkyline;
  vec3 c = mix(uSkyLow, uSkyTop, 1.0 - exp(-max(up, 0.0) * 4.0));
  float dx = p.x - uBody.x;
  float near = uBodyKind == 0 ? exp(-p.x * p.x * 1.2) : exp(-dx * dx * 2.6);
  c += uGlow * uHorizonLight * exp(-abs(up) * 8.0) * (0.22 + 0.5 * near);
  if (uBodyKind != 0) {
    float d = max(length(p - uBody.xy) - uBody.z, 0.0);
    float k = uBodyKind == 3 ? 0.6 : 1.0;
    c += uBodyColor * uHorizonLight * k * (0.10 * exp(-d * 9.0) + 0.045 * exp(-d * 3.0));
  }
  return c * (up < 0.0 ? exp(up * 4.0) : 1.0);
}`;

export const SKY_FS = PRECISION + SKY + /* glsl */ `
uniform float uAspect, uPixel, uStars, uTime;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float soft(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloud(vec2 p) { return 0.55 * soft(p) + 0.3 * soft(p * 2.1 + 5.2) + 0.15 * soft(p * 4.3 + 1.7); }

void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec3 c = skyLight(p);
  vec3 glow = vec3(0.0);
  float up = p.y - uSkyline;

  float cover = 0.0;
  if (uBodyKind != 0) {
    vec2 q = (p - uBody.xy) / uBody.z;
    float r = length(q);
    float px = uPixel / uBody.z;
    cover = 1.0 - smoothstep(1.0 - px, 1.0 + px, r);
    // light near the horizon is dimmed and swallowed by haze
    float low = mix(0.35, 1.0, smoothstep(-0.02, 0.22, up));
    if (uBodyKind == 1) {
      float limb = sqrt(max(1.0 - r * r, 0.0));
      vec2 bend = vec2(cloud(q * 2.3 + 4.0), cloud(q * 2.3 + 8.0)) - 0.5;
      float maria = smoothstep(0.44, 0.6, cloud(q * 1.5 + bend * 1.1 + 11.3)) * smoothstep(1.05, 0.55, r);
      float fine = cloud(q * 9.0 + bend * 3.0 + 3.1);
      vec3 disc = uBodyColor * (0.45 + 0.55 * limb) * (1.0 - 0.38 * maria) * (0.8 + 0.36 * fine) * 0.95;
      // the lower limb reddens and sinks into the haze
      disc = mix(disc, disc * vec3(1.0, 0.62, 0.42), 0.8 * smoothstep(0.3, -0.05, up)) * low;
      c = mix(c, disc, cover);
      glow += disc * cover * 0.28;
    } else if (uBodyKind == 2) {
      vec3 disc = uBodyColor * mix(vec3(1.0), uGlow * 1.6 + 0.12, 0.65 * smoothstep(0.7, -1.0, q.y)) * 1.25 * low;
      c = mix(c, disc, cover);
      glow += disc * cover * 0.3;
    } else {
      float a = atan(q.y, q.x);
      float rays = 0.5 + 0.9 * cloud(vec2(cos(a), sin(a)) * 2.6 + 9.0) * (0.6 + 0.4 * cos(2.0 * a));
      float out1 = max(r - 1.0, 0.0);
      float corona = exp(-out1 * 26.0) * 1.7 + exp(-out1 * 4.6) * 0.42 * rays + exp(-out1 * 1.7) * 0.09 * rays;
      float bead = exp(-dot(q - vec2(0.62, 0.785), q - vec2(0.62, 0.785)) * 90.0);
      vec3 light = uBodyColor * (corona + 3.0 * bead) * low;
      c = mix(c + light, uSkyTop * 0.4, cover);
      glow += light * 0.35 * (1.0 - cover);
    }
  }

  if (uStars > 0.0 && up > 0.0) {
    vec2 g = p * 70.0;
    vec2 id = floor(g);
    float h = hash(id + 17.0);
    if (h > 0.86) {
      vec2 s = vec2(hash(id + 3.1), hash(id + 7.7)) * 0.7 + 0.15;
      float d = length(g - id - s) / 70.0 / max(uPixel, 0.0006);
      float mag = pow((h - 0.86) / 0.14, 5.0);
      float twinkle = 0.8 + 0.2 * sin(uTime * (0.4 + h) + h * 400.0);
      float star = exp(-d * d * 0.9) * (0.10 + 1.1 * mag) * twinkle;
      star *= uStars * smoothstep(0.03, 0.4, up) * (1.0 - cover);
      vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), hash(id + 1.3));
      c += tint * star;
      glow += tint * star * 0.25;
    }
  }
  outColor = vec4(c, 1.0);
  outGlow = vec4(glow, 1.0);
}`;

/**
 * One instance per line, farthest first. Each instance is two strips: the
 * curtain, which hides everything behind the line, then the stroke over its
 * top edge. The curtain only reaches down to the next nearer line, because
 * that line's own curtain takes over from there; so the whole stack covers
 * each pixel little more than once.
 */
export const RIDGE_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uHeights;
uniform sampler2D uRows;
uniform int uCols, uRowCount;
uniform vec2 uViewport;    // pixels
uniform float uLens, uCameraHeight, uHorizon;
uniform float uWidth;      // stroke, pixels
uniform float uVariation;
flat out int vStroke;
flat out vec4 vRow;        // depth, opacity, stroke strength, distance
out vec2 vScreen;          // screen heights from the centre
out float vTop;            // height of the ridge line here
out vec4 vData;            // tone, pulse, drift, slope
out vec2 vEdge;            // pixels above the line's centre, half width

float screenX(int col) {
  float inner = float(uCols - 1 - 2 * ${GUARD});
  return (float(col) - 0.5 * float(uCols - 1)) / inner * uViewport.x / uViewport.y;
}
float screenY(float h, float z) { return uHorizon + uLens * (h - uCameraHeight) / z; }

void main() {
  int row = uRowCount - 1 - gl_InstanceID;
  int side = gl_VertexID & 1;
  int strip = gl_VertexID / (2 * uCols);
  int col = (gl_VertexID / 2) % uCols;
  vec4 r0 = texelFetch(uRows, ivec2(row, 0), 0);   // distance, noise z, rise, exit
  vec4 r1 = texelFetch(uRows, ivec2(row, 1), 0);   // density, depth, hash, reaches the bottom
  float z = r0.x;
  vec4 here = texelFetch(uHeights, ivec2(col, row), 0);
  vec2 p = vec2(screenX(col), screenY(here.r, z));

  float rise = smoothstep(0.0, 0.6, r0.z);
  vStroke = strip;
  // on its way out a line loses its stroke first and its curtain after, so
  // strokes never show through one another
  float stroke = smoothstep(0.2, 0.8, r0.w), curtain = smoothstep(0.0, 0.3, r0.w);
  vRow = vec4(r1.y, rise * curtain, r1.x * r0.z * stroke, z);
  vTop = here.r;
  vData = vec4(here.gba, 0.0);
  vEdge = vec2(0.0);

  if (strip == 0) {
    if (side == 1) {
      float bottom = -0.5 - 4.0 / uViewport.y;
      if (r1.w < 0.5) {
        float zn = texelFetch(uRows, ivec2(row - 1, 0), 0).x;
        float hn = texelFetch(uHeights, ivec2(col, row - 1), 0).r;
        bottom = min(p.y, screenY(hn, zn)) - 4.0 / uViewport.y;
      }
      p.y = min(p.y, bottom);
    }
  } else {
    int cl = max(col - 1, 0), cr = min(col + 1, uCols - 1);
    float hl = texelFetch(uHeights, ivec2(cl, row), 0).r, hr = texelFetch(uHeights, ivec2(cr, row), 0).r;
    vec2 tangent = normalize(vec2(screenX(cr) - screenX(cl), screenY(hr, z) - screenY(hl, z)));
    vec2 normal = vec2(-tangent.y, tangent.x);
    vData.w = tangent.y / max(tangent.x, 1e-4);

    // a few lines are drawn with a heavier hand, and each swells and thins along its length
    float heavy = smoothstep(0.72, 1.0, r1.z);
    float w = uWidth * mix(1.0, (0.55 + 1.5 * heavy) * (0.6 + 0.8 * here.a), uVariation);
    w *= mix(1.35, 0.75, sqrt(r1.y));
    float reach = 0.5 * max(w, 1.0) + 1.5;
    float s = side == 0 ? 1.0 : -1.0;
    vEdge = vec2(s * reach, 0.5 * w);
    p += normal * s * reach / uViewport.y;
  }
  vScreen = p;
  gl_Position = vec4(p.x * 2.0 * uViewport.y / uViewport.x, p.y * 2.0, 0.0, 1.0);
}`;

export const RIDGE_FS = PRECISION + SKY + /* glsl */ `
uniform vec3 uGround, uPulseColor;
uniform vec3 uRamp[3];
uniform float uLens, uCameraHeight, uHorizon, uAmplitude;
uniform float uBrightness, uCrest, uRim, uFill, uFillDepth, uHaze, uMist;
uniform int uColorBy;      // 0 height, 1 depth, 2 slope, 3 drift
flat in int vStroke;
flat in vec4 vRow;
in vec2 vScreen;
in float vTop;
in vec4 vData;
in vec2 vEdge;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGlow;

vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? mix(uRamp[0], uRamp[1], smoothstep(0.0, 0.5, t)) : mix(uRamp[1], uRamp[2], smoothstep(0.5, 1.0, t));
}

void main() {
  float depth = vRow.x, opacity = vRow.y, strength = vRow.z, z = vRow.w;
  float tone = vData.x, pulse = vData.y, drift = vData.z, slope = vData.w;

  // the air between: haze takes the colour of the sky behind it
  vec3 air = skyLight(vec2(vScreen.x, max(vScreen.y, uSkyline + 0.015)));
  float haze = 1.0 - exp(-uHaze * 2.4 * depth * sqrt(depth));
  float ground = (vScreen.y - uHorizon) * z / uLens + uCameraHeight;   // world height at this pixel
  float mist = uMist * smoothstep(0.02, 0.45, depth) * exp(-max(ground, 0.0) / (0.3 * uAmplitude + 0.02)) * (0.15 + 0.85 * drift * drift * 1.6);
  mist = 1.0 - exp(-mist);
  vec3 mistColor = air * 1.2 + uGlow * 0.2;

  float drop = max(vTop - ground, 0.0);
  float veil = uFill * exp(-drop / (uFillDepth * uAmplitude + 0.004));
  // coloured by the height of the pixel itself, so the veil has no streaks under a jagged line
  float level = clamp(ground / (uAmplitude + 0.001), 0.0, 1.0);
  vec3 veilHue = ramp(uColorBy == 1 ? depth : uColorBy == 3 ? drift : level * 1.1);
  veilHue = mix(veilHue, uPulseColor, 0.5 * clamp(pulse, 0.0, 1.0));
  float veilLight = uBrightness * mix(1.0, 0.2 + 1.2 * level, uCrest) * (1.0 + 1.2 * pulse);
  vec3 fill = uGround + veilHue * veilLight * veil * 0.36 * (0.45 + 0.55 * strength);
  fill = mix(fill, air, haze);
  fill = mix(fill, mistColor, mist);

  if (vStroke == 0) {
    outColor = vec4(fill * opacity, opacity);
    outGlow = vec4(fill * 0.04 * opacity, opacity);
    return;
  }
  // which way the light falls: slopes facing the sun or moon catch it
  float side = uBodyKind == 0 ? -1.0 : clamp((uBody.x - vScreen.x) * 5.0, -1.0, 1.0);
  float lit = smoothstep(-0.9, 0.9, -slope * side);

  float t = uColorBy == 0 ? tone * 1.3 : uColorBy == 1 ? depth : uColorBy == 2 ? lit : drift;
  vec3 hue = mix(ramp(t), uPulseColor, 0.75 * clamp(pulse, 0.0, 1.0));
  // near the sun or moon, the lit slopes take its colour
  float dx = vScreen.x - uBody.x;
  if (uBodyKind != 0) hue = mix(hue, uBodyColor, 0.8 * uRim * lit * exp(-dx * dx * 5.0) * smoothstep(0.0, 0.3, depth) * smoothstep(0.05, 0.5, tone));
  float light = uBrightness * mix(1.0, 0.10 + 1.5 * smoothstep(0.0, 0.9, tone), uCrest) * mix(1.0, 0.25 + 1.35 * lit, uRim);
  light *= 1.0 + 1.8 * pulse;

  // hairlines keep one pixel of width and give up light instead
  float halfWidth = max(vEdge.y, 0.5);
  float cover = clamp(halfWidth + 0.5 - abs(vEdge.x), 0.0, 1.0);
  float ink = cover * min(vEdge.y / 0.5, 1.0) * strength;
  // the curtain's edge, softened over the pixel above it
  float under = opacity * clamp(1.0 - vEdge.x, 0.0, 1.0);
  vec3 line = mix(hue * light, air * 1.5, 0.75 * haze);
  line = mix(line, mistColor, 0.7 * mist);
  float a = max(under, ink * opacity);
  vec3 c = fill * under * (1.0 - ink) + line * ink;
  outColor = vec4(c, a);
  outGlow = vec4(line * ink * (0.35 + 0.65 * pulse) + fill * 0.04 * under * (1.0 - ink), a);
}`;
