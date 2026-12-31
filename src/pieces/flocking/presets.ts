import { DEFAULT_SETTINGS, type DeepPartial, type FlockSettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<FlockSettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS (which is
 * itself the first preset, "Dusk Murmuration"), so every preset resolves to a
 * full, validated settings object.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'dusk',
    name: 'Dusk Murmuration',
    description: 'Two species, pale gold and sea-glass teal, weaving through a slow current while two ember predators cut through them.',
    settings: {},
  },
  {
    id: 'ink',
    name: 'Ink Currents',
    description: 'One large flock carried by a curl-noise current. No marks, only long ivory strokes on black.',
    settings: {
      seed: 3,
      flock: { count: 16000, species: 1, maxNeighbors: 10, minSpeed: 0.55 },
      speciesA: {
        color: '#efe6d2',
        accent: '#bcd3e0',
        separation: 1.3,
        separationRadius: 0.01,
        alignment: 1.5,
        alignmentRadius: 0.04,
        cohesion: 0.5,
        cohesionRadius: 0.05,
        maxSpeed: 0.2,
        maxForce: 0.8,
      },
      predators: { enabled: false },
      flow: { strength: 0.32, scale: 0.7, evolution: 0.05 },
      trails: { length: 6, opacity: 0.045, width: 0.45, softness: 0.15, intensity: 1, contrast: 1.8, glow: 0.2, speedTint: 0.35, brightnessJitter: 0.75 },
      agents: { size: 0 },
      post: { background: '#030304', backgroundGlow: '#0b0d12', bloomIntensity: 0.35, vignette: 0.5, saturation: 0.85 },
    },
  },
  {
    id: 'hunt',
    name: 'The Hunt',
    description: 'A dense slate-blue flock that bursts open around four coral predators.',
    settings: {
      seed: 27,
      flock: { count: 8000, species: 1, minSpeed: 0.5 },
      speciesA: {
        color: '#5d86bd',
        accent: '#bcd4f2',
        separationRadius: 0.012,
        alignment: 1.4,
        cohesion: 1.2,
        cohesionRadius: 0.07,
        maxSpeed: 0.3,
        maxForce: 1.1,
      },
      predators: { count: 4, speed: 0.4, maxForce: 0.9, sight: 0.45, fearRadius: 0.16, fear: 4.5, color: '#ff6b57', width: 2.2 },
      flow: { strength: 0.08 },
      trails: { length: 1.8, opacity: 0.13, width: 0.55, contrast: 1.6, glow: 0.45, speedTint: 0.7 },
      agents: { size: 1.1, opacity: 0.6 },
      post: { background: '#04050b', backgroundGlow: '#0d1426', bloomIntensity: 0.7 },
    },
  },
  {
    id: 'reef',
    name: 'Reef',
    description: 'Jade and coral shoals stream between rows of stones on a steady current.',
    settings: {
      seed: 19,
      flock: { count: 8000, species: 2, edges: 'wrap', maxNeighbors: 12 },
      speciesA: { color: '#4fc2a0', accent: '#c4f5df', maxSpeed: 0.24, alignment: 1.4, kinship: 0.2 },
      speciesB: { share: 0.6, color: '#f08a6c', accent: '#ffd6bd', maxSpeed: 0.22, cohesion: 1, kinship: 0 },
      predators: { enabled: false },
      obstacles: { enabled: true, layout: 'columns', count: 15, size: 0.045, avoidance: 3.5, opacity: 0.8, color: '#71808f' },
      wind: { enabled: true, strength: 0.18, angle: 0, gusts: 0.35 },
      flow: { strength: 0.1, scale: 0.4 },
      trails: { length: 3.2, opacity: 0.22, width: 0.55, glow: 0.4, speedTint: 0.4 },
      agents: { size: 0.8, opacity: 0.5 },
      post: { background: '#020708', backgroundGlow: '#08171b', bloomIntensity: 0.55 },
    },
  },
  {
    id: 'tribes',
    name: 'Three Tribes',
    description: 'Saffron, rose and cyan species that shun one another, so the sky divides into separate rivers.',
    settings: {
      seed: 52,
      flock: { count: 8000, species: 3 },
      speciesA: { color: '#f2b544', accent: '#ffe4a6', kinship: -0.5, maxSpeed: 0.25, cohesion: 1.1 },
      speciesB: { share: 1, color: '#e0607e', accent: '#ffc2cf', kinship: -0.5, maxSpeed: 0.23, alignment: 1.4, cohesion: 1.1 },
      speciesC: { share: 1, color: '#4cc3d9', accent: '#c7f4ff', kinship: -0.5, maxSpeed: 0.27, cohesion: 1.2 },
      predators: { enabled: false },
      flow: { strength: 0.12, scale: 0.8 },
      trails: { length: 3, opacity: 0.14, width: 0.6, contrast: 1.8, glow: 0.45, speedTint: 0.4 },
      agents: { size: 0.8, opacity: 0.5 },
      post: { background: '#05040a', backgroundGlow: '#120d1f', bloomIntensity: 0.65 },
    },
  },
  {
    id: 'orbits',
    name: 'Orbits',
    description: 'Violet and amber flocks drawn into slow orbits around two wandering attractors.',
    settings: {
      seed: 8,
      flock: { count: 12000, species: 2, maxNeighbors: 12 },
      speciesA: { color: '#8a6cf0', accent: '#d6c8ff', maxSpeed: 0.28, cohesion: 0.6, kinship: -0.3 },
      speciesB: { share: 0.7, color: '#f0973c', accent: '#ffd49a', maxSpeed: 0.3, cohesion: 0.6, kinship: -0.3 },
      predators: { enabled: false },
      flow: { enabled: false },
      attractors: { enabled: true, count: 2, strength: 0.45, swirl: 0.75, speed: 0.06 },
      trails: { length: 5, opacity: 0.05, width: 0.5, softness: 0.25, contrast: 1.8, glow: 0.5, speedTint: 0.4 },
      agents: { size: 0 },
      post: { background: '#05030a', backgroundGlow: '#140c24', bloomIntensity: 0.75, bloomRadius: 0.7 },
    },
  },
  {
    id: 'gale',
    name: 'Gale',
    description: 'A gusting wind on a wrapped sky: long streaks of bone and rust that never stop moving.',
    settings: {
      seed: 34,
      flock: { count: 4000, species: 2, edges: 'wrap' },
      speciesA: { color: '#e9e1cf', accent: '#ffffff', maxSpeed: 0.32 },
      speciesB: { share: 0.8, color: '#c8602f', accent: '#f6a873', maxSpeed: 0.3, kinship: 0.2 },
      predators: { count: 1, speed: 0.42, color: '#7fb8d6', width: 2 },
      wind: { enabled: true, strength: 0.35, angle: -12, gusts: 0.8 },
      flow: { strength: 0.12, scale: 0.35 },
      trails: { length: 4.5, opacity: 0.12, width: 0.5, softness: 0.2, contrast: 1.8, glow: 0.3, speedTint: 0.3 },
      agents: { size: 0.6, opacity: 0.4 },
      post: { background: '#060505', backgroundGlow: '#15100c', bloomIntensity: 0.45, saturation: 0.9 },
    },
  },
];

export const DEFAULT_PRESET_ID = 'dusk';

export function findPreset(id: string | null | undefined): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function resolvePreset(preset: Preset): FlockSettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
