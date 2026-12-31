import GUI from 'lil-gui';
import { addParam, downloadBlob, openFolderTitles } from '../lib/panel';
import type { AutomatonPiece } from './engine';
import type { AutomatonSettings, PresetBook } from './settings';

export interface Section {
  prefix: string;
  title: string;
  open?: boolean;
}

/** Folders every automaton panel ends with, after the piece's own. */
const BASE_SECTIONS: Section[] = [
  { prefix: 'look', title: 'Cells' },
  { prefix: 'sim', title: 'Simulation' },
  { prefix: 'brush', title: 'Brush' },
  { prefix: 'post', title: 'Finish' },
];

export interface AutomatonPanelOptions<S extends AutomatonSettings> {
  pieceId: string;
  book: PresetBook<S>;
  /** The piece's own folders (e.g. rule and colours), shown first. */
  sections: Section[];
  presetId: string;
  onPresetChange?: (id: string) => void;
}

/** The settings panel, generated from the piece's schema. Rebuilt when a preset loads. */
export class AutomatonPanel<S extends AutomatonSettings> {
  private gui: GUI | undefined;
  private readonly state: { preset: string };
  private pauseController: ReturnType<GUI['add']> | null = null;
  private readonly actions;

  constructor(
    private readonly piece: AutomatonPiece<S>,
    private readonly opts: AutomatonPanelOptions<S>,
  ) {
    this.state = { preset: opts.presetId };
    this.actions = {
      pause: () => this.togglePause(),
      restart: () => piece.reseed(),
      reseed: () => this.newSeed(),
      sow: () => piece.sow(),
      savePng: async () => {
        const blob = await piece.capture();
        if (blob) downloadBlob(blob, `physics-art-${opts.pieceId}-${this.state.preset}-${piece.settings.seed}.png`);
      },
      copySettings: () => navigator.clipboard?.writeText(JSON.stringify(piece.settings, null, 2)),
    };
    this.build();
  }

  togglePause(): void {
    this.piece.paused = !this.piece.paused;
    this.pauseController?.name(this.piece.paused ? 'resume' : 'pause');
  }

  newSeed(): void {
    this.piece.settings.seed = Math.floor(Math.random() * 10000);
    this.piece.reseed();
    this.gui?.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  /** Show or hide the whole panel (the H key). */
  toggleHidden(): void {
    if (this.gui) this.gui.show(this.gui._hidden);
  }

  loadPreset(id: string): void {
    const preset = this.opts.book.find(id);
    this.state.preset = preset.id;
    this.piece.applySettings(this.opts.book.resolve(preset));
    this.build();
    this.opts.onPresetChange?.(preset.id);
  }

  private build(): void {
    const wasClosed = this.gui?._closed ?? false;
    const wasHidden = this.gui?._hidden ?? false;
    const openFolders = openFolderTitles(this.gui);
    this.gui?.destroy();
    const gui = new GUI({ title: `physics-art / ${this.opts.pieceId}`, width: 300 });
    this.gui = gui;
    const { book } = this.opts;
    const presetNames = Object.fromEntries(book.presets.map((p) => [p.name, p.id]));
    gui.add(this.state, 'preset', presetNames).name('preset').onChange((id: string) => this.loadPreset(id));
    this.pauseController = gui.add(this.actions, 'pause').name(this.piece.paused ? 'resume' : 'pause');
    gui.add(this.actions, 'restart').name('restart');
    gui.add(this.actions, 'reseed').name('new seed');
    gui.add(this.actions, 'sow').name('sow cells');
    gui.add(this.actions, 'savePng').name('save PNG');
    gui.add(this.actions, 'copySettings').name('copy settings JSON');

    const sections = [...this.opts.sections, ...BASE_SECTIONS];
    for (const sec of sections) {
      const folder = gui.addFolder(sec.title);
      for (const path of Object.keys(book.schema)) {
        if (path.startsWith(`${sec.prefix}.`)) this.addParam(folder, path);
      }
      if (openFolders.has(sec.title) || (openFolders.size === 0 && sec.open)) folder.open();
      else folder.close();
    }
    this.addParam(gui.addFolder('Seed').close(), 'seed');
    if (wasClosed) gui.close();
    if (wasHidden) gui.hide();
  }

  private addParam(parent: GUI, path: string): void {
    addParam(parent, this.piece.settings, path, this.opts.book.schema[path], (rebuild) => {
      if (rebuild) this.piece.rebuild(true);
    });
  }

  destroy(): void {
    this.gui?.destroy();
  }
}
