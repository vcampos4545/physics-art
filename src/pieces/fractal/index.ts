import type { PieceDefinition } from '../types';
import { FractalPanel } from './gui';
import { FractalPiece } from './piece';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from './presets';

export const fractalPiece: PieceDefinition = {
  id: 'fractal',
  title: 'Fractal Dive',
  description: 'A slow dive into the Mandelbrot set and its relatives that never reaches the bottom.',
  mount(root, params) {
    const canvas = document.createElement('canvas');
    canvas.className = 'piece-canvas';
    canvas.style.cursor = 'crosshair';
    root.appendChild(canvas);

    const preset = findPreset(params.get('preset') ?? DEFAULT_PRESET_ID);
    const settings = resolvePreset(preset);
    const seed = params.get('seed');
    if (seed !== null && Number.isFinite(Number(seed))) settings.seed = Math.round(Number(seed));
    const speed = Number(params.get('speed'));
    if (params.has('speed') && Number.isFinite(speed)) settings.dive.speed = Math.max(0, Math.min(2, speed));

    const piece = new FractalPiece(canvas, settings);
    const warp = Number(params.get('warp'));
    if (params.has('warp') && warp > 0) piece.warp(warp);
    const showUi = params.get('ui') !== '0';
    const panel = showUi
      ? new FractalPanel(piece, {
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
      } else if (e.key === 'n' || e.key === 'N') piece.newDive();
      else if (e.key === 'r' || e.key === 'R') piece.reset();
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
