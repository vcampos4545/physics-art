// Settings every cellular automaton piece shares: the grid, the pace, how the
// cells are drawn and the final look. Each piece adds its own `rule` and
// `colors` sections on top.

import type { PostSettings } from '../gl/post';
import { type DeepPartial, type Schema, bool, choice, color, mergeSettings, num, validateAgainst } from '../lib/settings';

export const CELL_STYLES = ['soft', 'smooth', 'dots'] as const;
export type CellStyle = (typeof CELL_STYLES)[number];

export interface AutomatonSettings {
  seed: number;
  sim: {
    /** Cell size in CSS pixels: smaller cells mean a larger grid. */
    cellSize: number;
    /** Generations per second. */
    speed: number;
    /** Generations run before the first frame, so a fresh start already looks settled. */
    warmup: number;
    /** Sow fresh cells when the pattern dies out or freezes. */
    autoRenew: boolean;
  };
  look: {
    /** soft: blurred blobs; smooth: bilinear cells; dots: round beads. */
    style: CellStyle;
    /** Dot diameter as a share of the cell (dots style). */
    dotSize: number;
    /** Seconds over which the picture eases from one generation to the next. */
    smoothing: number;
    intensity: number;
    /** Share of the cells' light that feeds the bloom. */
    glow: number;
  };
  /** Pointer brush radius, in cells. */
  brush: { radius: number };
  post: PostSettings & {
    background: string;
    backgroundGlow: string;
  };
}

/** Schema entries for the shared sections. */
export function baseSchema(): Schema {
  return {
    seed: num(0, 9999, 1, 'seed', true),
    'sim.cellSize': num(1, 16, 0.5, 'cell size (px)', true),
    'sim.speed': num(0, 120, 0.5, 'generations / s'),
    'sim.warmup': num(0, 2000, 1, 'warm-up generations'),
    'sim.autoRenew': bool('renew when it stalls'),
    'look.style': choice(CELL_STYLES, 'cell style'),
    'look.dotSize': num(0.2, 1.4, 0.01, 'dot size'),
    'look.smoothing': num(0, 1, 0.005, 'smoothing (s)'),
    'look.intensity': num(0, 4, 0.01, 'intensity'),
    'look.glow': num(0, 3, 0.01, 'glow'),
    'brush.radius': num(1, 60, 1, 'brush radius (cells)'),
    'post.background': color('background'),
    'post.backgroundGlow': color('background glow'),
    'post.exposure': num(0.1, 4, 0.01, 'exposure'),
    'post.bloomIntensity': num(0, 3, 0.01, 'bloom intensity'),
    'post.bloomRadius': num(0, 1, 0.01, 'bloom radius'),
    'post.saturation': num(0, 2, 0.01, 'saturation'),
    'post.vignette': num(0, 1, 0.01, 'vignette'),
    'post.grain': num(0, 0.2, 0.001, 'grain'),
  };
}

/** Defaults for the shared sections; pieces override what suits them. */
export const BASE_DEFAULTS: AutomatonSettings = {
  seed: 1,
  sim: { cellSize: 3, speed: 20, warmup: 0, autoRenew: true },
  look: { style: 'soft', dotSize: 0.8, smoothing: 0.06, intensity: 1, glow: 0.5 },
  brush: { radius: 8 },
  post: {
    background: '#05060b',
    backgroundGlow: '#0c1322',
    exposure: 1,
    bloomIntensity: 0.6,
    bloomRadius: 0.6,
    saturation: 1,
    vignette: 0.5,
    grain: 0.02,
  },
};

export interface Preset<S> {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<S>;
}

/** Preset lookup and resolution for one piece. */
export class PresetBook<S extends AutomatonSettings> {
  constructor(
    readonly schema: Schema,
    readonly defaults: S,
    readonly presets: readonly Preset<S>[],
  ) {}

  /** The first preset is the default. */
  get defaultId(): string {
    return this.presets[0].id;
  }

  find(id: string | null | undefined): Preset<S> {
    return this.presets.find((p) => p.id === id) ?? this.presets[0];
  }

  resolve(preset: Preset<S>): S {
    return mergeSettings(this.defaults, preset.settings);
  }

  validate(s: S): string[] {
    return validateAgainst(this.schema, s);
  }
}
