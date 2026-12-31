import { DEFAULT_SETTINGS, type DeepPartial, type RidgeSettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<RidgeSettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS (which is
 * itself the first preset, "Moonrise"), so every preset resolves to a full,
 * validated settings object.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'moonrise',
    name: 'Moonrise',
    description: 'Gliding up a winding valley towards a low moon, its light along the crests that face it.',
    settings: {},
  },
  {
    id: 'alpenglow',
    name: 'Alpenglow',
    description: 'Sharp summits at dusk, violet in the valleys and rose to gold on the peaks, in front of a sinking sun.',
    settings: {
      seed: 23,
      motion: { morph: 0.1, speed: 0.8 },
      terrain: { scale: 0.34, octaves: 7, roughness: 0.52, ridge: 0.9, peaks: 1.5, amplitude: 2.2, valley: 0.7, valleyWidth: 2.4 },
      lines: { count: 180, spacing: 0.09, width: 1.1, crest: 0.6, rim: 0.6, fill: 0.4, fillDepth: 0.35 },
      view: { height: 1.5, tilt: 3, lens: 1.1, near: 1.8 },
      sky: { body: 'sun', size: 0.1, x: -0.2, altitude: 0.12, glow: 0.9, stars: 0.25, haze: 1, mist: 0.5 },
      post: { palette: 'alpenglow' },
    },
  },
  {
    id: 'dunes',
    name: 'Dunes',
    description: 'Wind over sand: long smooth crests that lean over and travel sideways under a hazy sun.',
    settings: {
      seed: 5,
      motion: { mode: 'wind', fly: 0.12, morph: 0.15, speed: 0.9 },
      terrain: { scale: 0.42, octaves: 3, roughness: 0.3, ridge: 0.35, peaks: 1.2, amplitude: 1, valley: 0, warp: 0.9 },
      lines: { count: 170, spacing: 0.075, width: 1.1, variation: 0.35, crest: 0.35, rim: 0.9, colorBy: 'slope', fill: 0.18, fillDepth: 0.4, minGap: 4.5 },
      view: { height: 1.7, tilt: 9, lens: 1.1, near: 1.9, sway: 0.3 },
      sky: { body: 'sun', size: 0.075, x: 0.38, altitude: 0.17, glow: 0.9, stars: 0, haze: 0.7, mist: 0.2 },
      post: { palette: 'dune' },
    },
  },
  {
    id: 'pulsar',
    name: 'Pulsar',
    description: 'Ivory traces on black, stacked flat and restless in the middle, with a warm pulse passing through.',
    settings: {
      seed: 19,
      motion: { mode: 'morph', fly: 0, wind: 0, pulse: 0.5, speed: 1.6 },
      terrain: { scale: 0.75, octaves: 5, roughness: 0.55, ridge: 0.15, peaks: 1.9, amplitude: 1.5, valley: -1, valleyWidth: 1.75, warp: 0.1 },
      lines: { count: 64, spacing: 0.19, width: 1.3, variation: 0.15, crest: 0.3, rim: 0, fill: 0.06, fillDepth: 0.2, minGap: 0 },
      view: { height: 6, tilt: 18.9, lens: 2.7, near: 11, sway: 0 },
      sky: { body: 'none', glow: 0.15, stars: 0, haze: 0.1, mist: 0 },
      post: { palette: 'ivory', bloomIntensity: 0.55, saturation: 0.95 },
    },
  },
  {
    id: 'tide',
    name: 'Night Tide',
    description: 'Open water at night: swells roll in from the horizon and carry a warm light across the wind waves.',
    settings: {
      seed: 31,
      motion: { mode: 'wind', fly: 0.25, morph: 0.7, pulse: 0.9, speed: 1.1 },
      terrain: { scale: 0.8, octaves: 4, roughness: 0.42, ridge: 0.3, peaks: 1, amplitude: 0.42, valley: 0, warp: 0.6 },
      lines: { count: 220, spacing: 0.055, width: 1, variation: 0.6, brightness: 0.95, crest: 0.6, rim: 0.7, fill: 0.2, fillDepth: 0.5, minGap: 4 },
      view: { height: 0.9, tilt: 7, lens: 1.1, near: 1.2, sway: 0.4 },
      sky: { body: 'moon', size: 0.065, x: -0.3, altitude: 0.27, glow: 0.7, stars: 0.6, haze: 0.7, mist: 0.3 },
      post: { palette: 'tide' },
    },
  },
  {
    id: 'sumi',
    name: 'Ink and Mist',
    description: 'A few broad ridges in grey wash, sinking into mist one behind the other, and a single vermilion sun.',
    settings: {
      seed: 42,
      motion: { morph: 0.15, wind: 0.05, speed: 0.6 },
      terrain: { scale: 0.26, octaves: 6, roughness: 0.46, ridge: 0.6, peaks: 1.6, amplitude: 2.6, valley: 0.5, valleyWidth: 2.5, warp: 0.5 },
      lines: { count: 44, spacing: 0.4, width: 1.3, variation: 0.8, brightness: 0.8, crest: 0.6, rim: 0.3, fill: 0.3, fillDepth: 0.5, minGap: 6 },
      view: { height: 1.7, tilt: 3, lens: 1.15, near: 2.2, sway: 0.6 },
      sky: { body: 'sun', size: 0.075, x: 0.3, altitude: 0.27, glow: 0.7, stars: 0, haze: 1.5, mist: 2 },
      post: { palette: 'sumi', bloomIntensity: 0.4, saturation: 1, grain: 0.045 },
    },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'No moon, only colour: indigo, jade and orchid drift slowly across restless hills.',
    settings: {
      seed: 8,
      motion: { morph: 0.6, wind: 0.2, pulse: 0.25, speed: 0.9 },
      terrain: { scale: 0.5, octaves: 5, roughness: 0.45, ridge: 0.2, peaks: 1.4, amplitude: 1.25, valley: 0.4, valleyWidth: 1.6, warp: 0.6 },
      lines: { count: 210, spacing: 0.065, width: 1.3, variation: 0.4, crest: 0.5, rim: 0.25, colorBy: 'drift', fill: 0.25, fillDepth: 0.3, minGap: 4 },
      view: { height: 1.45, tilt: 7, lens: 0.95, near: 1.3 },
      sky: { body: 'none', glow: 0.9, stars: 0.8, haze: 0.7, mist: 0.6 },
      post: { palette: 'aurora' },
    },
  },
  {
    id: 'eclipse',
    name: 'Eclipse',
    description: 'A black sun over a jagged range. Only the edges nearest the corona hold any light.',
    settings: {
      seed: 77,
      motion: { morph: 0.1, speed: 0.7 },
      terrain: { scale: 0.45, octaves: 6, roughness: 0.5, ridge: 1, peaks: 1.8, amplitude: 1.9, valley: 0.9, valleyWidth: 1.8, warp: 0.25 },
      lines: { count: 200, spacing: 0.07, width: 0.9, variation: 0.7, crest: 0.6, rim: 1, fill: 0.12, fillDepth: 0.2, minGap: 3.5 },
      view: { height: 1, tilt: -1, lens: 1.1, near: 1.3 },
      sky: { body: 'eclipse', size: 0.12, x: 0, altitude: 0.23, glow: 0.7, stars: 0.6, haze: 0.6, mist: 0.4 },
      post: { palette: 'corona' },
    },
  },
];

export const DEFAULT_PRESET_ID = 'moonrise';

export function findPreset(id: string | null | undefined): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function resolvePreset(preset: Preset): RidgeSettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
