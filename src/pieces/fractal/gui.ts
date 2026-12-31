import GUI, { type Controller } from 'lil-gui';
import { addParam, downloadBlob, openFolderTitles } from '../../lib/panel';
import { FRACTALS, FRACTAL_IDS, type FractalId } from './formulas';
import type { FractalPiece } from './piece';
import { PRESETS, findPreset, resolvePreset } from './presets';
import { SCHEMA } from './settings';

const SECTIONS: Array<{ prefix: string; title: string }> = [
  { prefix: 'dive', title: 'Dive' },
  { prefix: 'param', title: 'Parameter (Julia, Newton)' },
  { prefix: 'detail', title: 'Detail' },
  { prefix: 'color', title: 'Colour' },
  { prefix: 'post', title: 'Look' },
];

/** Julia's c and Newton's a when the fractal is switched from the panel. */
const PARAM_DEFAULTS: Partial<Record<FractalId, { re: number; im: number; drift: number; period: number }>> = {
  julia: { re: -0.123, im: 0.745, drift: 0.035, period: 0 },
  newton: { re: 1, im: 0, drift: 0.12, period: 2 },
};

export interface PanelOptions {
  presetId: string;
  onPresetChange?: (id: string) => void;
}

/** The settings panel, generated from the schema. Rebuilt when a preset loads. */
export class FractalPanel {
  private gui!: GUI;
  private state: { preset: string; fractal: FractalId };
  private readonly readout = { depth: '', iterations: '', target: '' };
  private readonly actions;
  private pauseController: Controller | null = null;
  private timer = 0;

  constructor(
    private readonly piece: FractalPiece,
    private readonly opts: PanelOptions,
  ) {
    this.state = { preset: opts.presetId, fractal: piece.settings.fractal };
    this.actions = {
      pause: () => {
        piece.paused = !piece.paused;
        this.syncPause();
      },
      newDive: () => piece.newDive(),
      restart: () => piece.reset(),
      savePng: async () => {
        const blob = await piece.capture();
        if (!blob) return;
        downloadBlob(blob, `physics-art-fractal-${piece.settings.fractal}-${piece.settings.seed}-1e${Math.round(piece.stats.depth)}.png`);
      },
      copySettings: () => navigator.clipboard?.writeText(JSON.stringify(piece.settings, null, 2)),
    };
    this.build();
    piece.onSettingsChanged = () => this.refresh();
    this.timer = window.setInterval(() => this.updateReadout(), 250);
  }

  toggleHidden(): void {
    this.gui.show(this.gui._hidden);
  }

  syncPause(): void {
    this.pauseController?.name(this.piece.paused ? 'resume' : 'pause');
  }

  refresh(): void {
    this.state.fractal = this.piece.settings.fractal;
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

  private updateReadout(): void {
    const st = this.piece.stats;
    this.readout.depth = `1e${st.depth.toFixed(1)}`;
    this.readout.iterations = `${st.maxIter}${st.bits > 53 ? `, ${st.bits}-bit ref` : ''}`;
    this.readout.target = st.target;
  }

  private build(): void {
    const wasClosed = this.gui?._closed ?? false;
    const wasHidden = this.gui?._hidden ?? false;
    const openFolders = openFolderTitles(this.gui);
    this.gui?.destroy();
    const gui = new GUI({ title: 'physics-art / fractal', width: 300 });
    this.gui = gui;
    const presetNames = Object.fromEntries(PRESETS.map((p) => [p.name, p.id]));
    gui.add(this.state, 'preset', presetNames).name('preset').onChange((id: string) => this.loadPreset(id));
    const fractalNames = Object.fromEntries(FRACTAL_IDS.map((id) => [FRACTALS[id].name, id]));
    gui.add(this.state, 'fractal', fractalNames).name('fractal').onChange((id: FractalId) => {
      const s = this.piece.settings;
      s.fractal = id;
      const p = PARAM_DEFAULTS[id];
      if (p) Object.assign(s.param, p);
      this.piece.rebuild(true);
      this.refresh();
    });
    this.pauseController = gui.add(this.actions, 'pause').name(this.piece.paused ? 'resume' : 'pause');
    gui.add(this.actions, 'newDive').name('new dive');
    gui.add(this.actions, 'restart').name('restart this dive');
    gui.add(this.actions, 'savePng').name('save PNG');
    gui.add(this.actions, 'copySettings').name('copy settings JSON');
    const info = gui.addFolder('Depth');
    info.add(this.readout, 'depth').name('zoom').listen().disable();
    info.add(this.readout, 'iterations').name('iterations').listen().disable();
    info.add(this.readout, 'target').name('reference').listen().disable();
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
    window.clearInterval(this.timer);
    this.piece.onSettingsChanged = null;
    this.gui.destroy();
  }
}
