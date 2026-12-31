import GUI, { type Controller } from 'lil-gui';
import { addParam, downloadBlob, openFolderTitles } from '../../lib/panel';
import type { InterferencePiece } from './piece';
import { PRESETS, findPreset, resolvePreset } from './presets';
import { SCHEMA } from './settings';

const SECTIONS: Array<{ prefix: string; title: string }> = [
  { prefix: 'array', title: 'Arrays' },
  { prefix: 'waves', title: 'Waves' },
  { prefix: 'medium', title: 'Medium (wave solver)' },
  { prefix: 'render', title: 'Rendering' },
  { prefix: 'sim', title: 'Simulation' },
  { prefix: 'post', title: 'Look' },
];

export interface PanelOptions {
  presetId: string;
  onPresetChange?: (id: string) => void;
}

/** The settings panel, generated from the schema. Rebuilt when a preset loads. */
export class InterferencePanel {
  private gui!: GUI;
  private state: { preset: string };
  private readonly actions;
  private pauseController: Controller | null = null;

  constructor(
    private readonly piece: InterferencePiece,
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
        this.refresh();
      },
      savePng: async () => {
        const blob = await piece.capture();
        if (!blob) return;
        downloadBlob(blob, `physics-art-interference-${this.state.preset}-${piece.settings.seed}.png`);
      },
      copySettings: () => navigator.clipboard?.writeText(JSON.stringify(piece.settings, null, 2)),
      clearSources: () => piece.clearSources(),
    };
    this.build();
    piece.onSettingsChanged = () => this.refresh();
  }

  toggleHidden(): void {
    this.gui.show(this.gui._hidden);
  }

  syncPause(): void {
    this.pauseController?.name(this.piece.paused ? 'resume' : 'pause');
  }

  /** Update every control from the live settings. */
  refresh(): void {
    this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  loadPreset(id: string): void {
    const preset = findPreset(id);
    this.state.preset = preset.id;
    this.piece.applySettings(resolvePreset(preset));
    this.piece.reset();
    this.build();
    this.opts.onPresetChange?.(preset.id);
  }

  private build(): void {
    const wasClosed = this.gui?._closed ?? false;
    const wasHidden = this.gui?._hidden ?? false;
    const openFolders = openFolderTitles(this.gui);
    this.gui?.destroy();
    const gui = new GUI({ title: 'physics-art / interference', width: 300 });
    this.gui = gui;
    const presetNames = Object.fromEntries(PRESETS.map((p) => [p.name, p.id]));
    gui.add(this.state, 'preset', presetNames).name('preset').onChange((id: string) => this.loadPreset(id));
    this.addParam(gui, 'scene');
    this.addParam(gui, 'solver');
    this.pauseController = gui.add(this.actions, 'pause').name(this.piece.paused ? 'resume' : 'pause');
    gui.add(this.actions, 'reset').name('restart');
    gui.add(this.actions, 'reseed').name('new seed');
    gui.add(this.actions, 'savePng').name('save PNG');
    gui.add(this.actions, 'copySettings').name('copy settings JSON');
    gui.add(this.actions, 'clearSources').name('clear placed sources');
    for (const sec of SECTIONS) {
      const folder = gui.addFolder(sec.title);
      for (const path of Object.keys(SCHEMA)) if (path.startsWith(`${sec.prefix}.`)) this.addParam(folder, path);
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
    this.piece.onSettingsChanged = null;
    this.gui.destroy();
  }
}
