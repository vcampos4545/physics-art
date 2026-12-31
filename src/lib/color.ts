// Colour helpers. Settings store sRGB hex strings; shaders work in linear RGB.

export type RGB = [number, number, number];

export function hexToSrgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Invalid colour: ${hex}`);
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function hexToLinear(hex: string): RGB {
  const [r, g, b] = hexToSrgb(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

/** Relative luminance of a colour given as sRGB hex. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToLinear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Pack a palette into a Float32Array of linear RGB triples, padded to `size` entries. */
export function packPalette(colors: readonly string[], size: number): Float32Array {
  const out = new Float32Array(size * 3);
  colors.slice(0, size).forEach((c, i) => out.set(hexToLinear(c), i * 3));
  return out;
}

export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
