import { DEFAULT_SETTINGS, type DeepPartial, type HorizonSettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<HorizonSettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS (which is
 * itself the first preset, "Veil"), so every preset resolves to a full,
 * validated settings object.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'veil',
    name: 'Veil',
    description: 'Silk threads of slate blue and lilac wound round the dark, turning gold where the gas comes towards you.',
    settings: {},
  },
  {
    id: 'furnace',
    name: 'Furnace',
    description: 'A thick, incandescent disk seen almost edge-on, its far side thrown up over the shadow.',
    settings: {
      seed: 3,
      camera: { distance: 26, elevation: 6, roll: 0, fov: 40, orbit: 0.5 },
      disk: { inner: 2.6, outer: 14, thickness: 0.02, density: 1.6, brightness: 1.1, filaments: 0.7, gaps: 0.4, turbulence: 1, scale: 1.8, stretch: 3.5, falloff: 0.7 },
      sky: { stars: 0.5, nebula: 0.2 },
      look: { palette: 'furnace', exposure: 1.2, bloomIntensity: 0.9 },
    },
  },
  {
    id: 'nacre',
    name: 'Nacre',
    description: 'A pearl-grey ribbon nearly edge-on, stars smeared into arcs along the rim of the shadow.',
    settings: {
      seed: 21,
      camera: { distance: 34, elevation: 2.2, roll: 14, fov: 30, orbit: 0.4 },
      disk: { inner: 3.4, outer: 22, thickness: 0.012, density: 0.9, brightness: 1, filaments: 0.85, gaps: 0.55, scale: 3, stretch: 4.5, turbulence: 0.5 },
      light: { doppler: 1.3 },
      sky: { stars: 1.6, starSize: 0.8, nebula: 0.35, nebulaScale: 1 },
      look: { palette: 'nacre', exposure: 1.4, saturation: 0.9 },
    },
  },
  {
    id: 'abyss',
    name: 'Abyss',
    description: 'From high above: teal rings and gaps spiralling in, a lensed nebula pulled round the hole.',
    settings: {
      seed: 42,
      camera: { distance: 36, elevation: 58, roll: 0, fov: 42, orbit: 1.2, sway: 4 },
      disk: { inner: 3, outer: 20, thickness: 0.015, density: 1, brightness: 1.1, filaments: 0.5, gaps: 0.5, scale: 3.2, stretch: 4, turbulence: 0.6 },
      sky: { nebula: 1.2, nebulaScale: 1.8, stars: 0.6 },
      look: { palette: 'abyss', exposure: 1.4 },
    },
  },
  {
    id: 'etching',
    name: 'Etching',
    description: 'Ink on paper: the disk as a wash, its light traced by isophotes, the spacetime grid sinking beneath.',
    settings: {
      seed: 5,
      camera: { distance: 30, elevation: 14, roll: -6, fov: 38, orbit: 0.6 },
      disk: { density: 1, brightness: 1, filaments: 0, detail: 0, gaps: 0.3, scale: 4, stretch: 6, turbulence: 0.5 },
      sky: { stars: 0.4, nebula: 0, ambient: 0 },
      extras: { grid: 0.8, gridSpacing: 2, gridDip: 5 },
      look: { palette: 'sumi', finish: 'ink', lines: 2.5, exposure: 1.2, vignette: 0.3, grain: 0.03 },
    },
  },
  {
    id: 'lantern',
    name: 'Lantern',
    description: 'A faint disk and a glowing body on a tilted orbit, its image split and drawn out as it passes behind.',
    settings: {
      seed: 11,
      camera: { distance: 28, elevation: 6, roll: 4, fov: 36, orbit: 0.3 },
      disk: { density: 0.6, brightness: 0.8, filaments: 0.9, gaps: 0.6, outer: 12, inner: 3.2 },
      sky: { stars: 1, nebula: 0.4 },
      extras: { body: 1.6, bodySize: 0.45, bodyOrbit: 6.5, bodyTilt: 15 },
      look: { palette: 'orchid', exposure: 1.4 },
    },
  },
  {
    id: 'ring',
    name: 'Einstein Ring',
    description: 'No disk, only sky: a dense field of stars and nebula folded into rings around the shadow.',
    settings: {
      seed: 8,
      camera: { distance: 22, elevation: 30, roll: 0, fov: 50, orbit: 2 },
      disk: { density: 0 },
      sky: { stars: 1.6, starSize: 0.6, nebula: 2.6, nebulaScale: 1.6, ambient: 0.2 },
      look: { palette: 'jade', exposure: 1.5, bloomIntensity: 0.9 },
    },
  },
  {
    id: 'contour',
    name: 'Contour',
    description: 'The gas drawn as fine glowing isophotes, like a map of its light, over a tilted grid.',
    settings: {
      seed: 17,
      camera: { distance: 32, elevation: 20, roll: 8, fov: 36, orbit: 0.7 },
      disk: { filaments: 0.05, detail: 0.1, gaps: 0.3, turbulence: 0.7, scale: 3.5, stretch: 5 },
      sky: { stars: 0.4, nebula: 0.2 },
      extras: { grid: 0.4, gridDip: 3, gridSpacing: 1.5 },
      look: { palette: 'abyss', finish: 'contours', lines: 2, exposure: 1.6, bloomIntensity: 0.9 },
    },
  },
];

export const DEFAULT_PRESET_ID = PRESETS[0].id;

export function findPreset(id: string | null): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

export function resolvePreset(p: Preset): HorizonSettings {
  return mergeSettings(DEFAULT_SETTINGS, p.settings);
}
