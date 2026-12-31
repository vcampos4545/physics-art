import type { PieceDefinition } from '../types';
import { InterferencePanel } from './gui';
import { InterferencePiece } from './piece';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from './presets';

export const interferencePiece: PieceDefinition = {
  id: 'interference',
  title: 'Interference',
  description: 'Phased arrays of coherent emitters steering, focusing and twisting beams of waves that interfere.',
  mount(root, params) {
    const canvas = document.createElement('canvas');
    canvas.className = 'piece-canvas';
    root.appendChild(canvas);

    const preset = findPreset(params.get('preset') ?? DEFAULT_PRESET_ID);
    const settings = resolvePreset(preset);
    const seed = params.get('seed');
    if (seed !== null && Number.isFinite(Number(seed))) settings.seed = Math.round(Number(seed));
    const warmup = params.has('warmup') ? Math.max(0, Number(params.get('warmup'))) : undefined;

    const piece = new InterferencePiece(canvas, settings, { warmup });
    const showUi = params.get('ui') !== '0';
    const panel = showUi
      ? new InterferencePanel(piece, {
          presetId: preset.id,
          onPresetChange: (id) => {
            const url = new URL(window.location.href);
            url.searchParams.set('preset', id);
            url.searchParams.delete('seed');
            history.replaceState(null, '', url);
          },
        })
      : null;

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'h' || e.key === 'H') panel?.toggleHidden();
      else if (e.key === ' ') {
        piece.paused = !piece.paused;
        panel?.syncPause();
        e.preventDefault();
      } else if (e.key === 'r' || e.key === 'R') piece.reset();
      else if (e.key === 'n' || e.key === 'N') {
        piece.settings.seed = Math.floor(Math.random() * 10000);
        piece.reset();
        panel?.refresh();
      } else if (e.key === 'c' || e.key === 'C') piece.clearSources();
      else if (e.key === '.') piece.step();
      else if (/^[1-9]$/.test(e.key) && panel) {
        const p = PRESETS[Number(e.key) - 1];
        if (p) panel.loadPreset(p.id);
      }
    };
    window.addEventListener('keydown', onKey);
    window.__physicsArt = { piece, panel };
    piece.start();
    return {
      dispose() {
        window.removeEventListener('keydown', onKey);
        panel?.destroy();
        piece.dispose();
        canvas.remove();
      },
    };
  },
};
