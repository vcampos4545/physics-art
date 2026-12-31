import { DEFAULT_SETTINGS, type DeepPartial, type FractalSettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<FractalSettings>;
}

/**
 * Curated dives. Each is a patch over DEFAULT_SETTINGS (itself the first
 * preset, "Gilded Descent"), so every preset resolves to a full, validated
 * settings object. Every one of them dives forever.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'gilded',
    name: 'Gilded Descent',
    description: 'An endless Mandelbrot dive in wine, copper and gold, choosing its own way through the filaments.',
    settings: {},
  },
  {
    id: 'abyss',
    name: 'Abyssal',
    description: 'The Mandelbrot set in deep sea colours: teal bands, pale hairlines and a slow turn.',
    settings: {
      seed: 23,
      dive: { speed: 0.3, rotation: -1.4, wander: 0.4 },
      color: { palette: 'abyss', bands: 5, glowRadius: 80, filaments: 1.1, trap: 0.35 },
      post: { bloomIntensity: 0.6 },
    },
  },
  {
    id: 'armada',
    name: 'Armada',
    description: 'The Burning Ship and the ghost fleets in its rigging, in ember and ash.',
    settings: {
      fractal: 'burning-ship',
      seed: 4,
      dive: { speed: 0.32, rotation: 0.3, wander: 0.3 },
      color: { palette: 'ember', bands: 7, glowRadius: 50, filaments: 0.8, trap: 0.15 },
    },
  },
  {
    id: 'rabbit',
    name: 'Drifting Rabbit',
    description: "A Julia set whose c wanders around Douady's rabbit; the dive falls through one of its repelling cycles forever.",
    settings: {
      fractal: 'julia',
      seed: 3,
      param: { re: -0.123, im: 0.745, drift: 0.035, driftSpeed: 0.5, period: 0 },
      dive: { speed: 0.3, rotation: 1.2, wander: 0.5 },
      color: { palette: 'nacre', bands: 5, glowRadius: 70, trap: 0.4, trapSize: 0.25, interior: 1.4 },
    },
  },
  {
    id: 'dendrite',
    name: 'Dendrite',
    description: 'Julia sets near c = i, branching like frost, between a dendrite and dust as c drifts.',
    settings: {
      fractal: 'julia',
      seed: 5,
      param: { re: 0, im: 1, drift: 0.05, driftSpeed: 0.35, period: 0 },
      dive: { speed: 0.32, rotation: -0.8, wander: 0.4 },
      color: { palette: 'moonlight', bands: 4, glowRadius: 45, filaments: 1.2, trap: 0.2 },
    },
  },
  {
    id: 'lace',
    name: 'Tricorn Lace',
    description: 'The Tricorn, Mandelbrot with a mirror in it: a slow drift around one of its small copies, in jade and copper.',
    settings: {
      fractal: 'tricorn',
      seed: 3,
      dive: { speed: 0.12, rotation: 0.6, wander: 0.5 },
      color: { palette: 'verdigris', bands: 6, glowRadius: 60 },
    },
  },
  {
    id: 'threefold',
    name: 'Threefold',
    description: 'The cubic Multibrot set, z³ + c, with threefold spirals all the way down.',
    settings: {
      fractal: 'multibrot',
      seed: 9,
      dive: { speed: 0.3, rotation: -0.6 },
      color: { palette: 'moonlight', bands: 5, glowRadius: 70, trap: 0.3 },
    },
  },
  {
    id: 'bloom',
    name: "Newton's Bloom",
    description: "The basins of Newton's method for a drifting cubic, met at an endless chain of junctions.",
    settings: {
      fractal: 'newton',
      seed: 2,
      param: { re: 1, im: 0, drift: 0.12, driftSpeed: 0.4, period: 2 },
      dive: { speed: 0.3, rotation: 0.5, wander: 0.4 },
      color: { palette: 'gilded', bands: 2, glowRadius: 40, filaments: 1, trap: 0, interior: 1 },
    },
  },
];

export const DEFAULT_PRESET_ID = 'gilded';

export function findPreset(id: string | null | undefined): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function resolvePreset(preset: Preset): FractalSettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
