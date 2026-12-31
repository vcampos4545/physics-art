import { DEFAULT_SETTINGS, type DeepPartial, type MorphSettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<MorphSettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS (which is
 * itself the first preset), so every preset resolves to a full, validated
 * settings object.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'nacre',
    name: 'Nacre',
    description: 'A few seeds grow into tissues that meet and turn into each other: dividing cells, labyrinths and clearings that close again.',
    settings: {},
  },
  {
    id: 'coral',
    name: 'Ember Coral',
    description: 'Branching coral in lacquered red, its moving parts glowing hot; clearings open and the coral grows back in.',
    settings: {
      seed: 21,
      reaction: { feed: 0.0545, kill: 0.0628 },
      growth: { scale: 3.4, variation: 0.45, patch: 360, clearings: 0.3, scaleVariation: 0.2 },
      flow: { anisotropy: 0.15 },
      seeding: { mode: 'ring' },
      light: { azimuth: 140, elevation: 30, relief: 2.2, specular: 1 },
      material: { palette: 'ember', finish: 'lacquer', colorBy: 'change', edges: 0.5, edgeLevel: 0.35, depth: 0.6 },
      post: { bloomIntensity: 0.7 },
    },
  },
  {
    id: 'whorl',
    name: 'Whorl',
    description: 'Ridges that follow circles around drifting centres, like fingerprints, in warm bone with a waxy sheen.',
    settings: {
      seed: 5,
      reaction: { feed: 0.033, kill: 0.0585 },
      growth: { scale: 3, variation: 0.3, patch: 420, clearings: 0, scaleVariation: 0.15, drift: 0.8 },
      flow: { anisotropy: 0.8, field: 'whorl', size: 260, turn: 0.8 },
      seeding: { mode: 'scatter', count: 24 },
      light: { azimuth: 115, elevation: 24, relief: 1.6, specular: 0.5, fill: 0.2 },
      material: { palette: 'bone', finish: 'wax', colorBy: 'depth', edges: 0.35, edgeLevel: 0.4, depth: 0.7 },
      post: { exposure: 0.8, bloomIntensity: 0.35, saturation: 0.9 },
    },
  },
  {
    id: 'malachite',
    name: 'Malachite',
    description: 'Long bands combed along one slowly turning direction, like a banded stone or a coat, in deep greens and gold.',
    settings: {
      seed: 34,
      reaction: { feed: 0.039, kill: 0.0605 },
      growth: { scale: 2.8, variation: 0.5, patch: 380, clearings: 0.2, scaleVariation: 0.5 },
      flow: { anisotropy: 0.85, field: 'parallel', size: 420, turn: 1 },
      seeding: { mode: 'field' },
      light: { azimuth: 60, elevation: 28, relief: 1.8, specular: 0.9 },
      material: { palette: 'malachite', finish: 'satin', colorBy: 'tissue', edges: 0.45, edgeLevel: 0.3, depth: 0.6 },
    },
  },
  {
    id: 'mitosis',
    name: 'Mitosis',
    description: 'Glassy cells that divide into the dark from four seeds, in deep sea blues; where a clearing passes they die and return.',
    settings: {
      seed: 12,
      reaction: { feed: 0.0367, kill: 0.0649 },
      growth: { scale: 3.6, variation: 0.25, patch: 300, clearings: 0.3, scaleVariation: 0.35 },
      flow: { anisotropy: 0 },
      seeding: { mode: 'seeds', count: 4 },
      light: { azimuth: 100, elevation: 38, relief: 2.4, specular: 1.1, fill: 0.2 },
      material: { palette: 'abyss', finish: 'glass', colorBy: 'age', edges: 0.8, edgeLevel: 0.25, depth: 0.8 },
      post: { bloomIntensity: 0.8 },
    },
  },
  {
    id: 'worms',
    name: 'Orchid Worms',
    description: 'Short worms that wriggle, split and pinch off in orchid and rose, in a soft satin light.',
    settings: {
      seed: 3,
      reaction: { feed: 0.07, kill: 0.063 },
      growth: { scale: 3.2, variation: 0.15, patch: 340, clearings: 0, scaleVariation: 0.25, drift: 1.4 },
      flow: { anisotropy: 0.3 },
      seeding: { mode: 'field' },
      light: { azimuth: 135, elevation: 30, relief: 1.8, specular: 0.8 },
      material: { palette: 'orchid', finish: 'satin', colorBy: 'change', edges: 0.55, edgeLevel: 0.3, depth: 0.5 },
    },
  },
  {
    id: 'lichen',
    name: 'Lichen',
    description: 'Crusts of spots and holes spreading from many specks, small in some places and large in others, on dark stone.',
    settings: {
      seed: 18,
      reaction: { feed: 0.042, kill: 0.0628 },
      growth: { scale: 2.6, variation: 0.6, patch: 220, clearings: 0.4, scaleVariation: 0.85 },
      flow: { anisotropy: 0.1 },
      seeding: { mode: 'scatter', count: 18 },
      light: { azimuth: 150, elevation: 22, relief: 2.4, specular: 0.4, fill: 0.15 },
      material: { palette: 'lichen', finish: 'wax', colorBy: 'age', edges: 0.4, edgeLevel: 0.3, depth: 0.65 },
      post: { bloomIntensity: 0.4 },
    },
  },
  {
    id: 'turbulence',
    name: 'Turbulence',
    description: 'A regime that never settles: tissue wanders, breaks, curls into rings and rejoins, in indigo with gold where it moves fastest.',
    settings: {
      seed: 9,
      reaction: { feed: 0.014, kill: 0.047 },
      growth: { scale: 3, variation: 0.35, patch: 320, clearings: 0, scaleVariation: 0.2 },
      flow: { anisotropy: 0.35, field: 'curl', size: 300 },
      seeding: { mode: 'seeds', count: 5 },
      light: { azimuth: 120, elevation: 30, relief: 1.6, specular: 1.1 },
      material: { palette: 'indigo', finish: 'lacquer', colorBy: 'change', edges: 0.7, edgeLevel: 0.3, depth: 0.5 },
    },
  },
];

export const DEFAULT_PRESET_ID = 'nacre';

export function findPreset(id: string | null | undefined): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function resolvePreset(preset: Preset): MorphSettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
