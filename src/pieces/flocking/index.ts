import type { PieceDefinition } from '../types';
import { FlockingPanel } from './gui';
import { FlockingPiece } from './piece';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from './presets';

export const flockingPiece: PieceDefinition = {
  id: 'flocking',
  title: 'Flocking',
  description: 'Thousands of boids with predators, obstacles, species and currents, painting their paths as fading strokes.',
  mount(root, params) {
    const canvas = document.createElement('canvas');
    canvas.className = 'piece-canvas';
    root.appendChild(canvas);

    const preset = findPreset(params.get('preset') ?? DEFAULT_PRESET_ID);
    const settings = resolvePreset(preset);
    const seed = params.get('seed');
    if (seed !== null && Number.isFinite(Number(seed))) settings.seed = Math.round(Number(seed));
    const count = Number(params.get('count'));
    if (params.has('count') && Number.isFinite(count) && count > 0) settings.flock.count = Math.round(count) as never;
    const warmup = params.has('warmup') ? Math.max(0, Number(params.get('warmup'))) : undefined;

    const piece = new FlockingPiece(canvas, settings, { warmup });
    const showUi = params.get('ui') !== '0';
    const panel = showUi
      ? new FlockingPanel(piece, {
          presetId: preset.id,
          onPresetChange: (id) => {
            const url = new URL(window.location.href);
            url.searchParams.set('preset', id);
            url.searchParams.delete('seed');
            url.searchParams.delete('count');
            history.replaceState(null, '', url);
          },
        })
      : null;

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'h' || e.key === 'H') panel?.toggleHidden();
      else if (e.key === ' ') {
        piece.paused = !piece.paused;
        e.preventDefault();
      } else if (e.key === 'r' || e.key === 'R') piece.reset();
      else if (e.key === 'c' || e.key === 'C') piece.clearObstacles();
      else if (e.key === '.') piece.step();
      else if (/^[1-9]$/.test(e.key) && panel) {
        const preset = PRESETS[Number(e.key) - 1];
        if (preset) panel.loadPreset(preset.id);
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
