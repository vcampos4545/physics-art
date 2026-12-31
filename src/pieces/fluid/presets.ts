import {
  DEFAULT_SETTINGS,
  type DeepPartial,
  type FluidSettings,
  mergeSettings,
} from "./settings";

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: DeepPartial<FluidSettings>;
}

/**
 * Curated starting points. Each is a patch over DEFAULT_SETTINGS, so every
 * preset resolves to a full, validated settings object. The base has the
 * particle trails layer off, so presets that show particles switch it on.
 */
export const PRESETS: readonly Preset[] = [
  {
    id: "ember",
    name: "Ember Veil",
    description:
      "Dye and vorticity glow, no particles. Oxblood and indigo smoke lit from inside by gold and violet vortices.",
    settings: {
      seed: 41,
      sim: { confinement: 0.5, drag: 0.14, dyeScale: 2.5, viscosity: 1.4 },
      forcing: { largeStrength: 0.5, mediumStrength: 0.5, stirrerSwirl: 2.8 },
      dye: {
        opacity: 1,
        intensity: 1.5,
        glow: 0.25,
        injection: 1.6,
        dissipation: 0.05,
        palette: ["#4a1218", "#1d1a4a", "#4a2410", "#2a0f2e"],
      },
      particles: { enabled: false },
      vorticity: {
        opacity: 0.85,
        intensity: 1.2,
        blend: "add",
        glow: 1.1,
        sensitivity: 0.07,
        contrast: 1.9,
        positive: ["#1a0b02", "#c46a1f", "#ffd9a0"],
        negative: ["#0d0718", "#6b3fa0", "#dcc8ff"],
      },
      post: {
        background: "#060406",
        backgroundGlow: "#140a10",
        bloomIntensity: 0.95,
        bloomRadius: 0.7,
        exposure: 1.1,
      },
    },
  },
  {
    id: "plume",
    name: "Plume",
    description:
      "Rising smoke. A hot source at the bottom lifts a glowing yellow, orange and green core through a billowing deep-blue envelope.",
    settings: {
      seed: 31,
      sim: {
        resolution: 384,
        dyeScale: 3,
        confinement: 0.45,
        drag: 0.04,
        viscosity: 0.8,
      },
      forcing: {
        largeStrength: 0.06,
        mediumStrength: 0.22,
        mediumScale: 0.12,
        stirrers: 0,
      },
      dye: {
        opacity: 1,
        intensity: 2.2,
        glow: 0.35,
        injection: 0,
        dissipation: 0.06,
        palette: ["#2a64cc", "#1f4fa8", "#3570d4", "#1a4594"],
      },
      particles: { enabled: false },
      vorticity: {
        opacity: 0.6,
        intensity: 1,
        blend: "add",
        glow: 0.2,
        sensitivity: 0.05,
        contrast: 1.6,
        positive: ["#02040c", "#14306a", "#5f8fd8"],
        negative: ["#02040c", "#102a5e", "#4a7cc8"],
      },
      plume: {
        enabled: true,
        buoyancy: 1.8,
        weight: 0.15,
        cooling: 0.2,
        heat: 4,
        smoke: 2.5,
        jet: 1.2,
        y: 0.03,
        radius: 0.026,
        wobble: 0.45,
        wobbleSpeed: 0.6,
        vent: 0.3,
        smokeColor: "#2a64cc",
        hot: ["#1fae4a", "#ff6a1a", "#ffe66b"],
        tint: 1,
      },
      post: {
        background: "#020204",
        backgroundGlow: "#04070e",
        bloomIntensity: 0.8,
        bloomRadius: 0.6,
        vignette: 0.6,
        exposure: 1.2,
      },
    },
  },
  {
    id: "nocturne",
    name: "Nocturne",
    description:
      "All three layers: teal and plum dye under ivory and amber filaments, with copper and teal vortex glow.",
    settings: { particles: { enabled: true } },
  },
  {
    id: "silk",
    name: "Silk Filaments",
    description:
      "Particles only. Hair-thin, long-lived trails that trace the flow like spun silk.",
    settings: {
      seed: 23,
      sim: { confinement: 0.28, drag: 0.1 },
      forcing: {
        largeStrength: 0.6,
        mediumStrength: 0.28,
        stirrerPush: 1.2,
        stirrerSwirl: 1.6,
      },
      dye: { enabled: false, injection: 0.6 },
      particles: {
        enabled: true,
        count: 8192,
        lifetime: 14,
        trailLength: 5,
        width: 0.4,
        softness: 0.15,
        deposit: 0.16,
        contrast: 1.9,
        intensity: 1,
        glow: 0.2,
        spawnBias: 0,
        palette: ["#f3ead8", "#d8c39a", "#b9cfc8", "#e6c4b8"],
        brightnessJitter: 0.75,
      },
      vorticity: { enabled: false },
      post: {
        background: "#040507",
        backgroundGlow: "#0b0f17",
        bloomIntensity: 0.3,
        vignette: 0.5,
      },
    },
  },
  {
    id: "nebula",
    name: "Ink Nebula",
    description:
      "Dense particle clouds. Soft round grains take the colour of the dye they are born in.",
    settings: {
      seed: 5,
      sim: { confinement: 0.38 },
      forcing: { mediumStrength: 0.45 },
      dye: {
        opacity: 0.35,
        intensity: 0.9,
        injection: 1.8,
        palette: ["#1c5a63", "#6a3355", "#2c3f7a", "#7a5a2a"],
      },
      particles: {
        enabled: true,
        count: 131072,
        lifetime: 9,
        lifeJitter: 0.8,
        trailLength: 0.6,
        width: 1.6,
        softness: 1,
        roundCaps: true,
        deposit: 0.012,
        contrast: 1.4,
        intensity: 0.85,
        colorMode: "dye",
        palette: ["#8fa9c4", "#e8c9a8", "#a8c4b8", "#d6b8d0"],
        glow: 0.5,
        spawnBias: 0.92,
      },
      vorticity: { enabled: false },
      post: {
        background: "#04050a",
        backgroundGlow: "#0a1020",
        bloomIntensity: 0.7,
      },
    },
  },
  {
    id: "murmuration",
    name: "Murmuration",
    description:
      "Three particle populations in jade, rose and saffron, braiding over a faint vorticity ground.",
    settings: {
      seed: 88,
      sim: { confinement: 0.35 },
      dye: { enabled: false },
      particles: {
        enabled: true,
        count: 12288,
        lifetime: 12,
        trailLength: 4,
        width: 0.65,
        softness: 0.35,
        deposit: 0.09,
        contrast: 1.8,
        intensity: 1,
        spawnBias: 0.85,
        colorMode: "populations",
        palette: ["#3fb59a", "#e06a8c", "#f0b44c"],
        brightnessJitter: 0.3,
        glow: 0.45,
      },
      vorticity: {
        opacity: 0.4,
        intensity: 0.6,
        blend: "add",
        glow: 0.3,
        sensitivity: 0.06,
        contrast: 1.4,
        positive: ["#05080f", "#1a3050", "#4f7fae"],
        negative: ["#08050f", "#2e1a48", "#7a5aa8"],
      },
      post: {
        background: "#05060a",
        backgroundGlow: "#0b0e18",
        bloomIntensity: 0.6,
      },
    },
  },
  {
    id: "marbled",
    name: "Marbled",
    description:
      "Vorticity alone, mapped like marbled paper: bone and slate against rust and sand on charcoal.",
    settings: {
      seed: 64,
      sim: { confinement: 0.65, drag: 0.08, resolution: 384, viscosity: 1.3 },
      forcing: {
        largeStrength: 0.7,
        mediumStrength: 0.55,
        stirrers: 6,
        stirrerSwirl: 3,
      },
      dye: { enabled: false },
      particles: { enabled: false },
      vorticity: {
        opacity: 1,
        intensity: 1,
        blend: "normal",
        glow: 0.15,
        sensitivity: 0.16,
        contrast: 0.85,
        positive: ["#0b0c10", "#5f6b7c", "#f2ede4"],
        negative: ["#0b0c10", "#7a4a32", "#e8b48a"],
      },
      post: {
        background: "#0a0b0e",
        backgroundGlow: "#121318",
        bloomIntensity: 0.25,
        saturation: 0.9,
        grain: 0.035,
      },
    },
  },
  {
    id: "tidepool",
    name: "Tidepool",
    description:
      "All layers, with trails that drift with the current so the painted history keeps folding.",
    settings: {
      seed: 12,
      sim: { confinement: 0.3, drag: 0.1 },
      forcing: { largeStrength: 0.65, stirrers: 4 },
      dye: {
        opacity: 0.7,
        intensity: 1,
        palette: ["#0d4a3e", "#16324a", "#3d4a1a", "#0f3a4a"],
        dissipation: 0.08,
      },
      particles: {
        enabled: true,
        count: 8192,
        trailLength: 5,
        trailDrift: 0.8,
        width: 0.5,
        deposit: 0.1,
        contrast: 1.6,
        intensity: 0.8,
        colorMode: "gradient",
        palette: ["#9fe0cf", "#f2e3b3", "#f0a68c", "#c2b6f0"],
        glow: 0.3,
      },
      vorticity: {
        opacity: 0.6,
        blend: "soft-light",
        intensity: 1.1,
        glow: 0.4,
        sensitivity: 0.1,
        positive: ["#081210", "#3f9c86", "#d8fff2"],
        negative: ["#120808", "#a0563f", "#ffe0cc"],
      },
      post: {
        background: "#030807",
        backgroundGlow: "#08161a",
        bloomIntensity: 0.5,
      },
    },
  },
];

export const DEFAULT_PRESET_ID = "ember";

export function findPreset(id: string | null | undefined): Preset {
  return (
    PRESETS.find((p) => p.id === id) ??
    PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!
  );
}

export function resolvePreset(preset: Preset): FluidSettings {
  return mergeSettings(DEFAULT_SETTINGS, preset.settings);
}
