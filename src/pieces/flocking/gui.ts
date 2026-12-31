import GUI from 'lil-gui';
import { addParam, downloadBlob, openFolderTitles } from '../../lib/panel';
import type { FlockingPiece } from './piece';
import { PRESETS, findPreset, resolvePreset } from './presets';
import { SCHEMA } from './settings';

const SECTIONS: Array<{ prefix: string; title: string }> = [
  { prefix: 'flock', title: 'Flock' },
  { prefix: 'speciesA', title: 'Species 1' },
  { prefix: 'speciesB', title: 'Species 2' },
  { prefix: 'speciesC', title: 'Species 3' },
  { prefix: 'predators', title: 'Predators' },
  { prefix: 'obstacles', title: 'Obstacles' },
  { prefix: 'wind', title: 'Wind' },
  { prefix: 'flow', title: 'Flow field' },
  { prefix: 'attractors', title: 'Attractors' },
  { prefix: 'pointer', title: 'Pointer' },
  { prefix: 'trails', title: 'Trails' },
  { prefix: 'agents', title: 'Agent marks' },
  { prefix: 'post', title: 'Look' },
];

export interface PanelOptions {
  presetId: string;
  onPresetChange?: (id: string) => void;
}

/** The settings panel, generated from the schema. Rebuilt when a preset loads. */
export class FlockingPanel {
  private gui!: GUI;
  private readonly state: { preset: string };
  private readonly actions;
  private pauseController: ReturnType<GUI['add']> | null = null;

  constructor(
    private readonly piece: FlockingPiece,
    private readonly opts: PanelOptions,
  ) {
    this.state = { preset: opts.presetId };
    this.actions = {
      pause: () => {
        piece.paused = !piece.paused;
        this.pauseController?.name(piece.paused ? 'resume' : 'pause');
      },
      reset: () => piece.reset(),
      reseed: () => {
        piece.settings.seed = Math.floor(Math.random() * 10000);
        piece.reset();
        this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
      },
      clearObstacles: () => piece.clearObstacles(),
      savePng: async () => {
        const blob = await piece.capture();
        if (!blob) return;
        downloadBlob(blob, `physics-art-flocking-${this.state.preset}-${piece.settings.seed}.png`);
      },
      copySettings: () => navigator.clipboard?.writeText(JSON.stringify(piece.settings, null, 2)),
    };
    this.build();
  }

  /** Show or hide the whole panel (the H key). */
  toggleHidden(): void {
    this.gui.show(this.gui._hidden);
  }

  loadPreset(id: string): void {
    const preset = findPreset(id);
    this.state.preset = preset.id;
    this.piece.applySettings(resolvePreset(preset));
    this.build();
    this.opts.onPresetChange?.(preset.id);
  }

  private build(): void {
    const wasClosed = this.gui?._closed ?? false;
    const wasHidden = this.gui?._hidden ?? false;
    const openFolders = openFolderTitles(this.gui);
    this.gui?.destroy();
    const gui = new GUI({ title: 'physics-art / flocking', width: 300 });
    this.gui = gui;
    const presetNames = Object.fromEntries(PRESETS.map((p) => [p.name, p.id]));
    gui.add(this.state, 'preset', presetNames).name('preset').onChange((id: string) => this.loadPreset(id));
    this.pauseController = gui.add(this.actions, 'pause').name(this.piece.paused ? 'resume' : 'pause');
    gui.add(this.actions, 'reset').name('restart flock');
    gui.add(this.actions, 'reseed').name('new seed');
    gui.add(this.actions, 'clearObstacles').name('clear placed obstacles');
    gui.add(this.actions, 'savePng').name('save PNG');
    gui.add(this.actions, 'copySettings').name('copy settings JSON');

    for (const sec of SECTIONS) {
      const folder = gui.addFolder(sec.title);
      for (const path of Object.keys(SCHEMA)) {
        if (path.startsWith(`${sec.prefix}.`)) this.addParam(folder, path);
      }
      if (openFolders.has(sec.title)) folder.open();
      else folder.close();
    }
    this.addParam(gui.addFolder('Seed').close(), 'seed');
    if (wasClosed) gui.close();
    if (wasHidden) gui.hide();
  }

  private addParam(parent: GUI, path: string): void {
    addParam(parent, this.piece.settings, path, SCHEMA[path], (rebuild) => {
      if (rebuild) this.piece.rebuild();
    });
  }

  destroy(): void {
    this.gui.destroy();
  }
}
