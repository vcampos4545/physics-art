// Schema-driven settings shared by every piece: a flat schema keyed by dotted
// path describes each tunable (its kind, range and label). The settings panel
// is generated from it and presets are validated against it.

type NumberSpec = { kind: 'number'; min: number; max: number; step: number; label: string; rebuild?: boolean };
type ChoiceSpec = { kind: 'choice'; options: readonly (string | number)[]; label: string; rebuild?: boolean };
type BoolSpec = { kind: 'bool'; label: string };
type ColorSpec = { kind: 'color'; label: string };
type PaletteSpec = { kind: 'palette'; min: number; max: number; label: string };
export type ParamSpec = NumberSpec | ChoiceSpec | BoolSpec | ColorSpec | PaletteSpec;
export type Schema = Record<string, ParamSpec>;

/** A number slider. `rebuild` marks settings that need GPU resources re-created. */
export const num = (min: number, max: number, step: number, label: string, rebuild = false): NumberSpec => ({ kind: 'number', min, max, step, label, rebuild });
export const choice = (options: readonly (string | number)[], label: string, rebuild = false): ChoiceSpec => ({ kind: 'choice', options, label, rebuild });
export const bool = (label: string): BoolSpec => ({ kind: 'bool', label });
export const color = (label: string): ColorSpec => ({ kind: 'color', label });
export const palette = (label: string, min = 1, max = 4): PaletteSpec => ({ kind: 'palette', min, max, label });

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export function cloneSettings<T>(s: T): T {
  return structuredClone(s);
}

/** Overlay a partial settings tree onto a base, returning a new object. */
export function mergeSettings<T>(base: T, patch: DeepPartial<T>): T {
  const out = cloneSettings(base) as unknown as Record<string, unknown>;
  const apply = (target: Record<string, unknown>, src: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(src)) {
      if (v === undefined) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        apply(target[k] as Record<string, unknown>, v as Record<string, unknown>);
      } else {
        target[k] = Array.isArray(v) ? [...v] : v;
      }
    }
  };
  apply(out, patch as Record<string, unknown>);
  return out as unknown as T;
}

export function getPath(s: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], s);
}

export function setPath(s: unknown, path: string, value: unknown): void {
  const keys = path.split('.');
  const last = keys.pop()!;
  const parent = keys.reduce<Record<string, unknown>>((o, k) => o[k] as Record<string, unknown>, s as Record<string, unknown>);
  parent[last] = value;
}

/** Every leaf path of a settings object (arrays count as leaves). */
export function leafPaths(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => leafPaths(v, prefix ? `${prefix}.${k}` : k));
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Problems with a settings object against a schema, or an empty list when it is valid. */
export function validateAgainst(schema: Schema, s: unknown): string[] {
  const errors: string[] = [];
  const paths = new Set(leafPaths(s));
  for (const p of Object.keys(schema)) if (!paths.has(p)) errors.push(`${p}: missing`);
  for (const p of paths) if (!(p in schema)) errors.push(`${p}: not in schema`);
  for (const [path, spec] of Object.entries(schema)) {
    const v = getPath(s, path);
    switch (spec.kind) {
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`${path}: not a number`);
        else if (v < spec.min || v > spec.max) errors.push(`${path}: ${v} outside [${spec.min}, ${spec.max}]`);
        break;
      case 'choice':
        if (!spec.options.includes(v as string | number)) errors.push(`${path}: ${String(v)} not one of ${spec.options.join(', ')}`);
        break;
      case 'bool':
        if (typeof v !== 'boolean') errors.push(`${path}: not a boolean`);
        break;
      case 'color':
        if (typeof v !== 'string' || !HEX.test(v)) errors.push(`${path}: ${String(v)} is not #rrggbb`);
        break;
      case 'palette':
        if (!Array.isArray(v) || v.length < spec.min || v.length > spec.max) errors.push(`${path}: needs ${spec.min}-${spec.max} colours`);
        else for (const c of v) if (typeof c !== 'string' || !HEX.test(c)) errors.push(`${path}: ${String(c)} is not #rrggbb`);
        break;
    }
  }
  return errors;
}
