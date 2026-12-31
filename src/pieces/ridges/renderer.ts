import { type GLCaps, FULLSCREEN_VS, Program, Target, drawFullscreen, formats } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import { noisePermutation } from '../../lib/noise';
import { PALETTES, type Palette } from './palettes';
import { BODIES, COLOR_BY, MAX_LINES, MAX_OCTAVES, type RidgeSettings } from './settings';
import { GUARD, HEIGHT_FS, RIDGE_FS, RIDGE_VS, SKY_FS } from './shaders';
import { type Camera, type Row, type TerrainFrame, rowHash, screenY } from './terrain';

export interface RidgeFrame {
  settings: RidgeSettings;
  rows: Row[];
  terrain: TerrainFrame;
  camera: Camera;
  /** Canvas pixels per CSS pixel. */
  pixelScale: number;
  time: number;
}

/** Draws a frame: heights of every line into a texture, the sky, the lines back to front, then the shared finish. */
export class Renderer {
  readonly post: PostChain;
  /** One texel per point: height, tone, pulse, drift. Row 0 is the nearest line. */
  heights: Target | null = null;
  private readonly heightProgram: Program;
  private readonly skyProgram: Program;
  private readonly ridgeProgram: Program;
  private readonly rowsTarget: Target;
  private readonly rowData = new Float32Array(MAX_LINES * 2 * 4);
  private readonly perm: WebGLTexture;
  private permSeed = -1;
  private readonly vao: WebGLVertexArrayObject;
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly indices: WebGLBuffer;
  private indexCount = 0;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.post = new PostChain(gl, caps);
    this.heightProgram = new Program(gl, FULLSCREEN_VS, HEIGHT_FS, 'ridge-heights');
    this.skyProgram = new Program(gl, FULLSCREEN_VS, SKY_FS, 'ridge-sky');
    this.ridgeProgram = new Program(gl, RIDGE_VS, RIDGE_FS, 'ridge-lines');
    this.rowsTarget = new Target(gl, MAX_LINES, 2, formats(gl, caps).rgba32);
    this.perm = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.perm);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, 512, 1);
    this.vao = gl.createVertexArray()!;
    this.emptyVao = gl.createVertexArray()!;
    this.indices = gl.createBuffer()!;
  }

  get width(): number {
    return this.post.width;
  }

  resize(width: number, height: number): void {
    this.post.resize(width, height);
  }

  /** Make room for `points` points on each of `rows` lines. */
  allocate(points: number, rows: number): void {
    const cols = points + 2 * GUARD;
    if (this.heights?.width === cols && this.heights.height === rows) return;
    const gl = this.gl;
    if (this.heights?.width !== cols) {
      // two strips per line (curtain, stroke) of two vertices per point
      const idx = new Uint16Array((cols - 1) * 6 * 2);
      let n = 0;
      for (let strip = 0; strip < 2; strip++) {
        for (let c = 0; c < cols - 1; c++) {
          const v = 2 * (strip * cols + c);
          idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], n);
          n += 6;
        }
      }
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.indexCount = n;
    }
    this.heights?.dispose();
    this.heights = new Target(gl, cols, rows, formats(gl, this.caps).rgba32);
  }

  uploadRows(rows: readonly Row[]): void {
    const d = this.rowData;
    rows.forEach((r, j) => {
      d.set([r.z, r.noiseZ, r.rise, r.exit], j * 4);
      // The curtain of the front line runs to the bottom of the screen, and so
      // does any behind one that is fading out, ready to take its place.
      const open = j === 0 || rows[j - 1].exit < 1;
      d.set([r.density, r.depth, rowHash(r.index), open ? 1 : 0], (MAX_LINES + j) * 4);
    });
    this.rowsTarget.upload(d);
  }

  /** Evaluate the terrain at every point of every line. */
  computeHeights(f: RidgeFrame, aspect: number): void {
    const gl = this.gl;
    const { terrain: t } = f.settings;
    if (f.settings.seed !== this.permSeed) {
      this.permSeed = f.settings.seed;
      gl.bindTexture(gl.TEXTURE_2D, this.perm);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, noisePermutation(this.permSeed));
    }
    const L = f.terrain.layers;
    const octaves = new Float32Array(MAX_OCTAVES * 3);
    L.octaves.forEach((o, i) => octaves.set(o, i * 3));
    const heights = this.heights!;
    this.heightProgram.use()
      .tex('uPerm', this.perm, 0)
      .tex('uRows', this.rowsTarget.texture, 1)
      .vec3v('uOctave', octaves)
      .vec3('uWarpX', L.warpX)
      .vec3('uWarpZ', L.warpZ)
      .vec3('uDrift', L.drift)
      .vec3('uCourse', L.course)
      .int('uOctaves', t.octaves)
      .float('uCols', heights.width)
      .float('uAspect', aspect)
      .float('uLens', f.camera.lens)
      .float('uCameraX', f.camera.x)
      .float('uScale', t.scale)
      .float('uRoughness', t.roughness)
      .float('uRidge', t.ridge)
      .float('uPeaks', t.peaks)
      .float('uAmplitude', t.amplitude)
      .float('uValley', t.valley)
      .float('uValleyWidth', t.valleyWidth)
      .float('uWarp', t.warp)
      .float('uWind', f.terrain.weights.wind)
      .float('uPulse', f.terrain.weights.pulse)
      .float('uPulsePhase', f.terrain.pulse);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    heights.bind();
    drawFullscreen(gl);
  }

  /** The sky and the lines, into the finishing chain's target. */
  drawScene(f: RidgeFrame): void {
    const gl = this.gl;
    const s = f.settings;
    const { width, height, target } = this.post;
    const aspect = width / height;
    const pal: Palette = PALETTES[s.post.palette];

    target.bind();
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    const sky = this.skyProgram.use();
    this.setSky(sky, s, f.camera, pal, aspect);
    sky.float('uAspect', aspect).float('uPixel', 1 / height).float('uStars', s.sky.stars).float('uTime', f.time);
    drawFullscreen(gl);

    const ramp = new Float32Array(9);
    pal.ramp.forEach((c, i) => ramp.set(hexToLinear(c), i * 3));
    const ridge = this.ridgeProgram.use();
    this.setSky(ridge, s, f.camera, pal, aspect);
    ridge
      .tex('uHeights', this.heights!.texture, 0)
      .tex('uRows', this.rowsTarget.texture, 1)
      .int('uCols', this.heights!.width)
      .int('uRowCount', f.rows.length)
      .vec2('uViewport', width, height)
      .float('uLens', f.camera.lens)
      .float('uCameraHeight', f.camera.height)
      .float('uHorizon', f.camera.horizon)
      .float('uWidth', s.lines.width * f.pixelScale)
      .float('uVariation', s.lines.variation)
      .vec3('uGround', hexToLinear(pal.ground))
      .vec3('uPulseColor', hexToLinear(pal.pulse))
      .vec3v('uRamp', ramp)
      .float('uAmplitude', s.terrain.amplitude)
      .float('uBrightness', s.lines.brightness)
      .float('uCrest', s.lines.crest)
      .float('uRim', s.lines.rim)
      .float('uFill', s.lines.fill)
      .float('uFillDepth', s.lines.fillDepth)
      .float('uHaze', s.sky.haze)
      .float('uMist', s.sky.mist)
      .int('uColorBy', COLOR_BY.indexOf(s.lines.colorBy));
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0, f.rows.length);
    gl.bindVertexArray(this.emptyVao);
    gl.disable(gl.BLEND);
  }

  render(f: RidgeFrame): void {
    this.allocate(f.settings.lines.detail, f.rows.length);
    this.uploadRows(f.rows);
    this.computeHeights(f, this.post.width / this.post.height);
    this.drawScene(f);
    this.post.present(f.settings.post, f.time);
  }

  private setSky(p: Program, s: RidgeSettings, cam: Camera, pal: Palette, aspect: number): void {
    const far = s.view.near + s.lines.count * s.lines.spacing;
    const skyline = screenY(cam, 0, far);
    p.vec3('uSkyTop', hexToLinear(pal.skyTop))
      .vec3('uSkyLow', hexToLinear(pal.skyLow))
      .vec3('uGlow', hexToLinear(pal.glow))
      .vec3('uBodyColor', hexToLinear(pal.body))
      .vec3('uBody', [0.5 * aspect * s.sky.x, skyline + s.sky.altitude, s.sky.size])
      .int('uBodyKind', BODIES.indexOf(s.sky.body))
      .float('uSkyline', skyline)
      .float('uHorizonLight', s.sky.glow);
  }

  dispose(): void {
    const gl = this.gl;
    this.heights?.dispose();
    this.rowsTarget.dispose();
    gl.deleteTexture(this.perm);
    gl.deleteBuffer(this.indices);
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.emptyVao);
    for (const p of [this.heightProgram, this.skyProgram, this.ridgeProgram]) p.dispose();
    this.post.dispose();
  }
}
