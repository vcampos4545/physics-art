import { DEFAULT_SETTINGS, type DeepPartial, type GalaxySettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<GalaxySettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS (which is
 * itself the first preset, "Tidal Embrace"), so every preset resolves to a
 * full, validated settings object.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'embrace',
    name: 'Tidal Embrace',
    description: 'Two spirals on a parabolic collision course: tidal tails, a bridge, then one glowing remnant. Starts over with a new seed.',
    settings: {},
  },
  {
    id: 'whirlpool',
    name: 'Whirlpool',
    description: 'A small companion swings past a large disk and raises two grand-design arms and a bridge.',
    settings: {
      seed: 11,
      scenario: 'flyby',
      sim: { timeScale: 1.4, friction: 0.15, cycle: 110 },
      galaxy: { young: 0.4, gas: 0.12 },
      camera: { distance: 30, elevation: 62, azimuth: 20, orbitSpeed: 0.6 },
      glow: { emission: 1, dust: 0.9 },
    },
  },
  {
    id: 'bar',
    name: 'Barred Spiral',
    description: 'A heavy, cold disk in a light halo. A bar grows out of the noise within a few turns and drives two trailing arms.',
    settings: {
      seed: 5,
      scenario: 'barred',
      sim: { timeScale: 1.8, cycle: 90, friction: 0 },
      galaxy: { toomreQ: 1.1, young: 0.4, gas: 0.12, thickness: 0.06 },
      camera: { distance: 17, elevation: 70, azimuth: 0, orbitSpeed: 1.2, sway: 8 },
      stars: { size: 1.5 },
      glow: { diffuse: 1, dust: 1.1 },
      post: { palette: 'jade', bloomIntensity: 0.55 },
    },
  },
  {
    id: 'spiral',
    name: 'Lone Spiral',
    description: 'A single disk in its halo, slowly breaking into flocculent spiral arms lit by young stars.',
    settings: {
      seed: 8,
      scenario: 'spiral',
      sim: { timeScale: 1.6, cycle: 85, friction: 0, sources: 6144 },
      galaxy: { toomreQ: 1.15, young: 0.45, gas: 0.12 },
      camera: { distance: 16, elevation: 58, azimuth: 30, orbitSpeed: 1.5, sway: 10 },
      glow: { diffuse: 0.9, emission: 1, dust: 1 },
      post: { palette: 'iris' },
    },
  },
  {
    id: 'cartwheel',
    name: 'Cartwheel',
    description: 'A compact galaxy drops through the centre of a face-on disk and sends a ring of starbirth rolling outwards.',
    settings: {
      seed: 2,
      scenario: 'ring',
      sim: { timeScale: 1.5, friction: 0.3, cycle: 120 },
      galaxy: { gas: 0.16, young: 0.4 },
      camera: { distance: 19, elevation: 50, azimuth: -60, orbitSpeed: 1 },
      stars: { starburst: 1.4 },
      glow: { emission: 1.3 },
      post: { palette: 'ember' },
    },
  },
  {
    id: 'gathering',
    name: 'Gathering',
    description: 'Four galaxies of different sizes falling together, each in its own colour, slowly merging into one.',
    settings: {
      seed: 21,
      scenario: 'group',
      sim: { stars: 131072, sources: 2048, timeScale: 1.6, friction: 0.3, cycle: 280 },
      camera: { distance: 46, elevation: 40, azimuth: 10, orbitSpeed: 0.6 },
      stars: { colorMode: 'galaxy', size: 1.4 },
      glow: { diffuse: 0.7, dust: 0.4 },
      post: { palette: 'aurelian', bloomIntensity: 0.7 },
    },
  },
  {
    id: 'long-exposure',
    name: 'Long Exposure',
    description: 'The collision in silver with light trails, as if on a plate exposed for an age; stars coloured by their speed.',
    settings: {
      seed: 14,
      sim: { timeScale: 1.4 },
      camera: { distance: 30, elevation: 75, orbitSpeed: 0, sway: 0 },
      stars: { trails: 1, trailLength: 4, colorMode: 'speed', size: 1.2, brightness: 0.8 },
      glow: { diffuse: 0.4, emission: 0.4, dust: 0.3, fieldStars: 0.2 },
      post: { palette: 'silver', bloomIntensity: 0.45, saturation: 0.9 },
    },
  },
  {
    id: 'doppler',
    name: 'Doppler',
    description: 'A merger seen edge-on, each star tinted by its motion along the line of sight: approaching cool, receding warm.',
    settings: {
      seed: 31,
      camera: { distance: 32, elevation: 12, azimuth: 70, orbitSpeed: 0.5, sway: 4 },
      stars: { colorMode: 'doppler' },
      glow: { emission: 0.4 },
      post: { palette: 'iris' },
    },
  },
];

export const DEFAULT_PRESET_ID = 'embrace';

export function findPreset(id: string | null | undefined): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function resolvePreset(preset: Preset): GalaxySettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
