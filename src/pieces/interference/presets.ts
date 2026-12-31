import { DEFAULT_SETTINGS, type DeepPartial, type InterferenceSettings, mergeSettings } from './settings';

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<InterferenceSettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS (which is
 * itself the first preset, "Chorus"), so every preset resolves to a full,
 * validated settings object.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: 'chorus',
    name: 'Chorus',
    description: 'Three arrays a major triad apart, each in its own colour, sweeping focused beams that cross and part while the arrays slowly turn.',
    settings: {},
  },
  {
    id: 'searchlight',
    name: 'Searchlight',
    description: 'One long array sweeping its beam across the dark. As the spacing drifts past half a wavelength, grating lobes bloom beside it.',
    settings: {
      seed: 3,
      scene: 'horizon',
      waves: { wavelength: 0.026, frequency: 0.5, chord: 'unison' },
      array: { elements: 38, spacing: 0.6, taper: 0, steer: 0, sweep: 40, sweepPeriod: 34, focus: 0, breathe: 0.85, orbit: 0 },
      render: { envelope: 1.1, ripples: 0.5, sharpness: 10, contours: 0.15, isolines: 0.35, phaseColor: 0, range: 22, gain: 7, persistence: 0.3 },
      post: { palette: 'ink', exposure: 1.45, bloomIntensity: 0.6, saturation: 0.9 },
    },
  },
  {
    id: 'vortex',
    name: 'Vortex',
    description: 'A ring of emitters whose phase winds three times around it: spiral wavefronts around a dark core that cannot be lit.',
    settings: {
      seed: 5,
      scene: 'ring',
      waves: { wavelength: 0.085, frequency: 0.3, chord: 'unison' },
      array: { elements: 18, spacing: 0.6, taper: 0, sweep: 0, focus: 0, vortex: 3, breathe: 0.3, orbit: 3 },
      render: { envelope: 0.7, ripples: 0.7, sharpness: 3, contours: 0.9, contourDensity: 2, phaseColor: 1, range: 24, gain: 2, persistence: 0.3 },
      post: { palette: 'aurora', bloomIntensity: 0.5 },
    },
  },
  {
    id: 'speckle',
    name: 'Time Reversal',
    description: 'Fifty emitters scattered at random, phased so their waves meet at one wandering point: a sharp focus in a field of speckle.',
    settings: {
      seed: 12,
      scene: 'scatter',
      waves: { wavelength: 0.045, frequency: 0.4, chord: 'unison' },
      array: { elements: 50, spacing: 1.4, taper: 0, sweep: 0, focus: 0.8, breathe: 0.5, orbit: 0 },
      render: { envelope: 1.4, ripples: 0.6, sharpness: 6, contours: 0.12, isolines: 0, phaseColor: 0.25, range: 16, gain: 8, persistence: 2.5, emitters: 0.8 },
      post: { palette: 'nacre', bloomIntensity: 0.7 },
    },
  },
  {
    id: 'moire',
    name: 'Moiré',
    description: 'Two arrays a fifth apart facing each other, drawn only as wavefront lines; a slow chirp breathes the spacing of the lines.',
    settings: {
      seed: 9,
      scene: 'facing',
      waves: { wavelength: 0.034, frequency: 0.3, chord: 'fifth', chirp: 0.18, chirpRate: 0.03 },
      array: { elements: 3, spacing: 0.5, taper: 0, sweep: 40, sweepPeriod: 60, focus: 0, breathe: 0.4, orbit: 0 },
      render: { envelope: 0, ripples: 0, contours: 1.6, contourDensity: 2, isolines: 0, phaseColor: 0, range: 24, gain: 6, persistence: 0.15, emitters: 0.6 },
      post: { palette: 'ink', bloomIntensity: 0.35, saturation: 0.95 },
    },
  },
  {
    id: 'slits',
    name: 'Double Slit',
    description: 'A plane-wave beam from an array meets a wall with two slits; the time-domain wave equation fans it out into fringes.',
    settings: {
      seed: 4,
      scene: 'single',
      solver: 'wave',
      sim: { detail: 450, timeScale: 4 },
      waves: { wavelength: 0.036, frequency: 1.4, chord: 'unison' },
      array: { elements: 22, spacing: 0.5, taper: 0.4, steer: 0, sweep: 8, sweepPeriod: 40, focus: 0, breathe: 0.2, orbit: 0 },
      medium: { walls: 'slits', slits: 2, slitWidth: 1.2, slitGap: 5 },
      render: { envelope: 1, ripples: 0.75, sharpness: 4, contours: 0.2, isolines: 0, phaseColor: 0.1, range: 32, gain: 8, persistence: 0.5 },
      post: { palette: 'tidewater' },
    },
  },
  {
    id: 'resonance',
    name: 'Resonance',
    description: 'A ring sings inside a reflecting stadium. Echoes pile up into standing waves, a chaotic billiard of light.',
    settings: {
      seed: 6,
      scene: 'ring',
      solver: 'wave',
      sim: { detail: 450, timeScale: 4 },
      waves: { wavelength: 0.04, frequency: 1.2, chord: 'unison' },
      array: { elements: 10, spacing: 0.8, taper: 0, steer: 20, sweep: 60, sweepPeriod: 50, focus: 0, vortex: 1, breathe: 0.3, orbit: 2 },
      medium: { walls: 'cavity', loss: 0.12 },
      render: { envelope: 0.9, ripples: 0.7, sharpness: 3, contours: 0.25, phaseColor: 0.45, range: 30, gain: 0, persistence: 0.5 },
      post: { palette: 'ember', bloomIntensity: 0.55 },
    },
  },
  {
    id: 'lens',
    name: 'Lens',
    description: 'A broad beam passes through a slow glass lens and narrows to a focus; the lens bends the wavefronts as they cross it.',
    settings: {
      seed: 2,
      scene: 'single',
      solver: 'wave',
      sim: { detail: 450, timeScale: 4 },
      waves: { wavelength: 0.03, frequency: 1.6, chord: 'unison' },
      array: { elements: 30, spacing: 0.5, taper: 0.6, steer: 0, sweep: 12, sweepPeriod: 36, focus: 0, breathe: 0.15, orbit: 0 },
      medium: { walls: 'lens' },
      render: { envelope: 1, ripples: 0.6, sharpness: 5, contours: 0.35, phaseColor: 0, range: 30, gain: 7, persistence: 0.5 },
      post: { palette: 'verdigris' },
    },
  },
  {
    id: 'crystal',
    name: 'Crystal',
    description: 'A steered beam strikes a disc of rods in a hexagonal lattice and scatters into the Bragg directions.',
    settings: {
      seed: 8,
      scene: 'single',
      solver: 'wave',
      sim: { detail: 450, timeScale: 4 },
      waves: { wavelength: 0.032, frequency: 1.5, chord: 'unison' },
      array: { elements: 18, spacing: 0.5, taper: 0.5, steer: 0, sweep: 18, sweepPeriod: 44, focus: 0, breathe: 0.2, orbit: 0 },
      medium: { walls: 'crystal' },
      render: { envelope: 1, ripples: 0.55, sharpness: 5, contours: 0.2, phaseColor: 0.3, range: 32, gain: 7, persistence: 0.5 },
      post: { palette: 'nacre' },
    },
  },
];

export const DEFAULT_PRESET_ID = 'chorus';

export function findPreset(id: string | null | undefined): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function resolvePreset(preset: Preset): InterferenceSettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
