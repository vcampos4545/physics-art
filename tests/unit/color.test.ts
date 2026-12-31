import { describe, expect, test } from 'vitest';
import { hexToLinear, hexToSrgb, luminance, packPalette, srgbToLinear } from '../../src/lib/color';

describe('colour helpers', () => {
  test('hex parsing', () => {
    expect(hexToSrgb('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(() => hexToSrgb('#fff')).toThrow();
  });

  test('sRGB decoding matches the standard curve', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 10);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
    expect(hexToLinear('#ffffff')).toEqual([1, 1, 1]);
  });

  test('luminance orders colours', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#ffffff')).toBeCloseTo(1, 6);
    expect(luminance('#00ff00')).toBeGreaterThan(luminance('#ff0000'));
  });

  test('packPalette pads to a fixed size', () => {
    const p = packPalette(['#ffffff', '#000000'], 4);
    expect(p.length).toBe(12);
    expect(Array.from(p.slice(0, 3))).toEqual([1, 1, 1]);
    expect(Array.from(p.slice(6))).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
