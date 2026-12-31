import { type GLCaps, FULLSCREEN_VS, PingPong, Program, Target, drawFullscreen, formats } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import type { Flock } from './flock';
import { COLOR_SLOTS, COMPOSITE, MARK_FS, MARK_VS, SEGMENT_FS, SEGMENT_VS, TRAIL_FADE } from './shaders';
import { type FlockSettings, MAX_OBSTACLES, MAX_PREDATORS, SPECIES_IDS, TRAIL_BLENDS } from './settings';

const FLOATS = 8;
const PREDATOR_WEIGHT = 4;

/**
 * The image side of the piece: a persistent HDR trail canvas that every
 * agent paints its latest step into and that fades exponentially, a layer of
 * agent marks redrawn each frame, the compositor (background, obstacles,
 * trails, marks) and the shared bloom and finishing passes.
 */
export class Renderer {
  width = 0;
  height = 0;
  private trail!: PingPong;
  private marks!: Target;
  private readonly post: PostChain;
  private readonly fade: Program;
  private readonly segments: Program;
  private readonly markProgram: Program;
  private readonly composite: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private data = new Float32Array(0);
  private instances = 0;
  private readonly colors = new Float32Array(COLOR_SLOTS * 3);
  private readonly accents = new Float32Array(COLOR_SLOTS * 3);
  private readonly obstacleData = new Float32Array(MAX_OBSTACLES * 3);

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.fade = new Program(gl, FULLSCREEN_VS, TRAIL_FADE, 'trail-fade');
    this.segments = new Program(gl, SEGMENT_VS, SEGMENT_FS, 'segments');
    this.markProgram = new Program(gl, MARK_VS, MARK_FS, 'marks');
    this.composite = new Program(gl, FULLSCREEN_VS, COMPOSITE, 'flock-composite');
    this.post = new PostChain(gl, caps);
    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, FLOATS * 4, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, FLOATS * 4, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.disposeTargets();
    const gl = this.gl;
    const f = formats(gl, this.caps);
    this.width = width;
    this.height = height;
    // Half float is plenty for an image that fades, and blends at twice the
    // rate of 32-bit float where thousands of strokes overlap.
    this.trail = new PingPong(gl, width, height, f.rgba16);
    this.trail.clear();
    this.marks = new Target(gl, width, height, f.rgba16);
    this.post.resize(width, height);
  }

  clearTrails(): void {
    this.trail?.clear();
  }

  /** Copy every agent's latest segment and colour slot into the instance buffer. */
  upload(flock: Flock, s: FlockSettings): void {
    const gl = this.gl;
    const pred = s.predators.enabled ? flock.predators.count : 0;
    const total = flock.n + pred;
    if (this.data.length < total * FLOATS) this.data = new Float32Array((flock.n + MAX_PREDATORS) * FLOATS);
    const d = this.data;
    const maxSpeed = SPECIES_IDS.map((id) => s[id].maxSpeed);
    const { x, y, px, py, vx, vy, species, weight } = flock;
    for (let i = 0, o = 0; i < flock.n; i++, o += FLOATS) {
      const sp = species[i];
      d[o] = px[i];
      d[o + 1] = py[i];
      d[o + 2] = x[i];
      d[o + 3] = y[i];
      d[o + 4] = sp;
      d[o + 5] = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]) / maxSpeed[sp];
      d[o + 6] = weight[i];
      d[o + 7] = 1;
    }
    const p = flock.predators;
    for (let k = 0; k < pred; k++) {
      const o = (flock.n + k) * FLOATS;
      d[o] = p.px[k];
      d[o + 1] = p.py[k];
      d[o + 2] = p.x[k];
      d[o + 3] = p.y[k];
      d[o + 4] = 3;
      d[o + 5] = Math.hypot(p.vx[k], p.vy[k]) / s.predators.speed;
      // One predator against thousands of prey: its stroke is deposited
      // more densely so it still reads as a distinct line.
      d[o + 6] = PREDATOR_WEIGHT;
      d[o + 7] = s.predators.width;
    }
    this.instances = total;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, d.subarray(0, total * FLOATS), gl.STREAM_DRAW);

    SPECIES_IDS.forEach((id, k) => {
      this.colors.set(hexToLinear(s[id].color), k * 3);
      this.accents.set(hexToLinear(s[id].accent), k * 3);
    });
    const pc = hexToLinear(s.predators.color);
    this.colors.set(pc, 9);
    // Predators run hot: their accent leans toward white.
    this.accents.set(pc.map((c) => c + (1 - c) * 0.5), 9);
  }

  private agentUniforms(p: Program, s: FlockSettings, worldWidth: number): Program {
    return p
      .vec3v('uColor', this.colors)
      .vec3v('uAccent', this.accents)
      .float('uSpeedTint', s.trails.speedTint)
      .vec2('uWorld', worldWidth, 1)
      .vec2('uViewport', this.width, this.height);
  }

  /** Fade the trail canvas, then paint this frame's segments into it. */
  paintTrails(s: FlockSettings, dt: number, pixelScale: number, worldWidth: number): void {
    const gl = this.gl;
    this.fade
      .use()
      .tex('uTrail', this.trail.read.texture, 0)
      .float('uFade', Math.exp(-dt / Math.max(s.trails.length, 1e-3)))
      .float('uFloor', 2e-5 * dt * 60);
    this.trail.write.bind();
    drawFullscreen(gl);

    const seg = this.agentUniforms(this.segments.use(), s, worldWidth);
    seg
      .float('uHalfWidth', s.trails.width * pixelScale)
      .float('uMaxSegment', this.height * 0.25)
      .float('uSoftness', s.trails.softness)
      .float('uOpacity', s.trails.opacity);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.instances);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    this.trail.swap();
  }

  render(flock: Flock, s: FlockSettings, time: number, pixelScale: number): void {
    // Marks are sized in CSS pixels.
    const gl = this.gl;
    // ---- agent marks ----
    this.marks.clear();
    if (s.agents.size > 0 && s.agents.opacity > 0) {
      this.agentUniforms(this.markProgram.use(), s, flock.width).float('uSize', s.agents.size * pixelScale);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.instances);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }

    // ---- composite ----
    const obstacles = s.obstacles.enabled ? flock.obstacles : flock.placedObstacles;
    const count = Math.min(obstacles.length, MAX_OBSTACLES);
    obstacles.slice(0, count).forEach((o, i) => this.obstacleData.set([o.x, o.y, o.r], i * 3));
    const comp = this.composite.use();
    comp
      .tex('uTrail', this.trail.read.texture, 0)
      .tex('uMarks', this.marks.texture, 1)
      .vec2('uViewport', this.width, this.height)
      .vec2('uWorld', flock.width, 1)
      .vec3('uBackground', hexToLinear(s.post.background))
      .vec3('uBackgroundGlow', hexToLinear(s.post.backgroundGlow))
      .float('uTrailIntensity', s.trails.intensity)
      .float('uTrailContrast', s.trails.contrast)
      .float('uTrailGlow', s.trails.glow)
      .int('uTrailBlend', TRAIL_BLENDS.indexOf(s.trails.blend))
      .float('uMarkOpacity', s.agents.opacity)
      .float('uMarkGlow', s.agents.glow)
      .vec3v('uObstacles', this.obstacleData)
      .int('uObstacleCount', count)
      .vec3('uObstacleColor', hexToLinear(s.obstacles.color))
      .float('uObstacleOpacity', count > 0 ? s.obstacles.opacity : 0);
    this.post.target.bind();
    drawFullscreen(gl);

    this.post.present(s.post, time);
  }

  private disposeTargets(): void {
    if (!this.trail) return;
    this.trail.dispose();
    this.marks.dispose();
  }

  dispose(): void {
    this.disposeTargets();
    this.post.dispose();
    for (const p of [this.fade, this.segments, this.markProgram, this.composite]) p.dispose();
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteVertexArray(this.vao);
  }
}
