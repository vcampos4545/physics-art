import type { PieceDefinition } from '../types';
import { GalaxyPanel } from './gui';
import { GalaxyPiece } from './piece';
import { DEFAULT_PRESET_ID, PRESETS, findPreset, resolvePreset } from './presets';

export const galaxyPiece: PieceDefinition = {
  id: 'galaxy',
  title: 'Galaxy',
  description: 'Galaxies in collision: a self-gravitating N-body system of tens of thousands of stars in dark halos.',
  mount(root, params) {
    const canvas = document.createElement('canvas');
    canvas.className = 'piece-canvas';
    canvas.style.cursor = 'grab';
    root.appendChild(canvas);

    const preset = findPreset(params.get('preset') ?? DEFAULT_PRESET_ID);
    const settings = resolvePreset(preset);
    const seed = params.get('seed');
    if (seed !== null && Number.isFinite(Number(seed))) settings.seed = Math.round(Number(seed));
    const stars = Number(params.get('stars'));
    if (params.has('stars') && Number.isFinite(stars)) settings.sim.stars = stars;
    const warmup = params.has('warmup') ? Math.max(0, Number(params.get('warmup'))) : undefined;

    const piece = new GalaxyPiece(canvas, settings, { warmup });
    const showUi = params.get('ui') !== '0';
    const panel = showUi
      ? new GalaxyPanel(piece, {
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
      } else if (e.key === '.') piece.step();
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
