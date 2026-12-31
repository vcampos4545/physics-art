import GUI from 'lil-gui';
import { addParam, downloadBlob, openFolderTitles } from '../../lib/panel';
import type { FluidPiece } from './piece';
import { PRESETS, findPreset, resolvePreset } from './presets';
import { SCHEMA } from './settings';

const SECTIONS: Array<{ prefix: string; title: string; open: boolean }> = [
  { prefix: 'dye', title: 'Dye layer', open: false },
  { prefix: 'particles', title: 'Particle trails', open: false },
  { prefix: 'vorticity', title: 'Vorticity layer', open: false },
  { prefix: 'plume', title: 'Plume (rising smoke)', open: false },
  { prefix: 'sim', title: 'Simulation', open: false },
  { prefix: 'forcing', title: 'Forcing', open: false },
  { prefix: 'post', title: 'Look', open: false },
];

export interface PanelOptions {
  presetId: string;
  onPresetChange?: (id: string) => void;
}

/** The settings panel, generated from the schema. Rebuilt when a preset loads. */
export class FluidPanel {
  private gui: GUI;
  private state: { preset: string };
  private readonly actions;

  constructor(
    private readonly piece: FluidPiece,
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
        piece.reseed();
        this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
      },
      savePng: async () => {
        const blob = await piece.capture();
        if (blob) downloadBlob(blob, `physics-art-fluid-${this.state.preset}-${piece.settings.seed}.png`);
      },
      copySettings: () => navigator.clipboard?.writeText(JSON.stringify(piece.settings, null, 2)),
    };
    this.gui = this.build();
  }

  private pauseController: ReturnType<GUI['add']> | null = null;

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

  private build(): GUI {
    const wasClosed = this.gui?._closed ?? false;
    const wasHidden = this.gui?._hidden ?? false;
    const openFolders = openFolderTitles(this.gui);
    this.gui?.destroy();
    const gui = new GUI({ title: 'physics-art / fluid', width: 300 });
    this.gui = gui;
    const presetNames = Object.fromEntries(PRESETS.map((p) => [p.name, p.id]));
    gui.add(this.state, 'preset', presetNames).name('preset').onChange((id: string) => this.loadPreset(id));
    this.pauseController = gui.add(this.actions, 'pause').name(this.piece.paused ? 'resume' : 'pause');
    gui.add(this.actions, 'reset').name('restart simulation');
    gui.add(this.actions, 'reseed').name('new seed');
    gui.add(this.actions, 'savePng').name('save PNG');
    gui.add(this.actions, 'copySettings').name('copy settings JSON');
    this.addParam(gui, 'layerOrder');

    for (const sec of SECTIONS) {
      const folder = gui.addFolder(sec.title);
      for (const path of Object.keys(SCHEMA)) {
        if (path.startsWith(`${sec.prefix}.`)) this.addParam(folder, path);
      }
      if (openFolders.has(sec.title) || (openFolders.size === 0 && sec.open)) folder.open();
      else folder.close();
    }
    this.addParam(gui.addFolder('Seed').close(), 'seed');
    if (wasClosed) gui.close();
    if (wasHidden) gui.hide();
    return gui;
  }

  private addParam(parent: GUI, path: string): void {
    addParam(parent, this.piece.settings, path, SCHEMA[path], (rebuild) => {
      if (path === 'seed') this.piece.reseed();
      else if (rebuild) this.piece.rebuild();
    });
  }

  destroy(): void {
    this.gui.destroy();
  }
}
