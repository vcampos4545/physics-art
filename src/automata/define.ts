import type { PieceDefinition } from '../pieces/types';
import { type AutomatonRule, AutomatonPiece } from './engine';
import { AutomatonPanel, type Section } from './panel';
import type { AutomatonSettings, PresetBook } from './settings';

export interface AutomatonDefinition<S extends AutomatonSettings> {
  id: string;
  title: string;
  description: string;
  rule: AutomatonRule<S>;
  book: PresetBook<S>;
  /** The piece's own panel folders, shown before the shared ones. */
  sections: Section[];
}

/**
 * Turn a rule, its schema and presets into a piece of the series. URL
 * parameters: ?preset=<id>, ?seed=<n>, ?ui=0 (no panel).
 */
export function automatonPiece<S extends AutomatonSettings>(def: AutomatonDefinition<S>): PieceDefinition {
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    mount(root, params) {
      const canvas = document.createElement('canvas');
      canvas.className = 'piece-canvas';
      root.appendChild(canvas);

      const { book } = def;
      const preset = book.find(params.get('preset'));
      const settings = book.resolve(preset);
      const seed = params.get('seed');
      if (seed !== null && Number.isFinite(Number(seed))) settings.seed = Math.abs(Math.round(Number(seed))) % 10000;

      const piece = new AutomatonPiece(canvas, def.rule, settings);
      const panel = params.get('ui') !== '0'
        ? new AutomatonPanel(piece, {
            pieceId: def.id,
            book,
            sections: def.sections,
            presetId: preset.id,
            onPresetChange: (id) => {
              const url = new URL(window.location.href);
              url.searchParams.set('preset', id);
              url.searchParams.delete('seed');
              history.replaceState(history.state, '', url);
            },
          })
        : null;

      const onKey = (e: KeyboardEvent) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === 'h' || e.key === 'H') panel?.toggleHidden();
        else if (e.key === ' ') {
          if (panel) panel.togglePause();
          else piece.paused = !piece.paused;
          e.preventDefault();
        } else if (e.key === 'r' || e.key === 'R') piece.reseed();
        else if (e.key === 'n' || e.key === 'N') panel?.newSeed();
        else if (e.key === 's' || e.key === 'S') piece.sow();
        else if (e.key === '.') piece.step();
        else if (/^[1-9]$/.test(e.key) && panel) {
          const p = book.presets[Number(e.key) - 1];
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
}
