// lil-gui helpers shared by the pieces' settings panels: one control per
// schema entry, bound to the live settings object.

import type GUI from 'lil-gui';
import type { ParamSpec } from './settings';

/**
 * Add the control for `path` (a dotted path into `settings`) to `parent`.
 * `after` runs when a number or choice finishes changing, with whether the
 * schema marks the setting as needing a rebuild.
 */
export function addParam(
  parent: GUI,
  settings: object,
  path: string,
  spec: ParamSpec,
  after: (rebuild: boolean) => void = () => {},
): void {
  const keys = path.split('.');
  const key = keys.pop()!;
  let obj = settings as Record<string, unknown>;
  for (const k of keys) obj = obj[k] as Record<string, unknown>;
  const rebuild = 'rebuild' in spec && !!spec.rebuild;
  const done = () => after(rebuild);
  switch (spec.kind) {
    case 'number':
      parent.add(obj, key, spec.min, spec.max, spec.step).name(spec.label).onFinishChange(done);
      break;
    case 'choice':
      parent.add(obj, key, spec.options as (string | number)[]).name(spec.label).onFinishChange(done);
      break;
    case 'bool':
      parent.add(obj, key).name(spec.label).onFinishChange(done);
      break;
    case 'color':
      parent.addColor(obj, key).name(spec.label);
      break;
    case 'palette': {
      const arr = obj[key] as unknown as Record<string, string> & string[];
      arr.forEach((_, i) => parent.addColor(arr, String(i)).name(`${spec.label} ${i + 1}`));
      break;
    }
  }
}

/** Remember which folders are open so a rebuilt panel keeps the same layout. */
export function openFolderTitles(gui: GUI | undefined): Set<string> {
  return new Set(gui?.foldersRecursive().filter((f) => !f._closed).map((f) => f.$title.textContent ?? '') ?? []);
}

/** Trigger a browser download of a blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
