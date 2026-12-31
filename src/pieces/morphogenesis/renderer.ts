import { type GLCaps, FULLSCREEN_VS, Program, drawFullscreen } from '../../gl/gl';
import { PostChain } from '../../gl/post';
import { hexToLinear } from '../../lib/color';
import { PALETTES } from './palettes';
import { type Finish, type MorphSettings } from './settings';
import { MATERIAL_FS } from './shaders';
import type { MorphSim } from './sim';

/** How each finish takes the light. */
export const FINISH_LOOK: Record<Finish, { shine: number; sheen: number; wrap: number; clear: number; translucency: number }> = {
  satin: { shine: 36, sheen: 0.6, wrap: 0.05, clear: 0.15, translucency: 0.5 },
  lacquer: { shine: 140, sheen: 1.2, wrap: 0.1, clear: 0.6, translucency: 0.3 },
  wax: { shine: 10, sheen: 0.22, wrap: 0.55, clear: 0, translucency: 1 },
  glass: { shine: 220, sheen: 1.4, wrap: 0.15, clear: 0.8, translucency: 1.6 },
};

/** Direction towards the light, from the azimuth and elevation in degrees. */
export function lightDirection(azimuth: number, elevation: number): [number, number, number] {
  const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}

/** Draws the tissue as a lit material into the finishing chain, then finishes it. */
export class Renderer {
  readonly post: PostChain;
  private readonly material: Program;
  private readonly vao: WebGLVertexArrayObject;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly caps: GLCaps,
  ) {
    this.post = new PostChain(gl, caps);
    this.material = new Program(gl, FULLSCREEN_VS, MATERIAL_FS, 'morph-material');
    this.vao = gl.createVertexArray()!;
  }

  get width(): number {
    return this.post.width;
  }

  resize(width: number, height: number): void {
    this.post.resize(width, height);
  }

  /** The lit picture, before the finish. */
  drawMaterial(sim: MorphSim, s: MorphSettings, pixelScale: number, fade = 1): void {
    const gl = this.gl;
    const pal = PALETTES[s.material.palette];
    const look = FINISH_LOOK[s.material.finish];
    const ramp = new Float32Array(9);
    pal.ramp.forEach((c, i) => ramp.set(hexToLinear(c), i * 3));
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    this.post.target.bind();
    this.material
      .use()
      .tex('uSurface', sim.surface.texture, 0)
      .vec2('uGrid', sim.width, sim.height)
      .float('uCellPx', this.post.width / sim.width)
      .vec3('uLight', lightDirection(s.light.azimuth, s.light.elevation))
      .float('uRelief', s.light.relief)
      .float('uSpecular', s.light.specular)
      .float('uFill', s.light.fill)
      .float('uShine', look.shine)
      .float('uSheen', look.sheen)
      .float('uWrap', look.wrap)
      .float('uClear', look.clear)
      .float('uTranslucency', look.translucency)
      .vec3('uGround', hexToLinear(pal.ground))
      .vec3('uEdge', hexToLinear(pal.edge))
      .vec3('uSheenColor', hexToLinear(pal.sheen))
      .vec3v('uRamp', ramp)
      .float('uEdges', s.material.edges)
      .float('uEdgeLevel', s.material.edgeLevel)
      .float('uDepth', s.material.depth)
      .float('uFade', fade)
      .float('uPixel', pixelScale);
    drawFullscreen(gl);
  }

  render(sim: MorphSim, s: MorphSettings, pixelScale: number, time: number, fade = 1): void {
    sim.buildSurface(s);
    this.drawMaterial(sim, s, pixelScale, fade);
    this.post.present(s.post, time);
  }

  dispose(): void {
    this.material.dispose();
    this.gl.deleteVertexArray(this.vao);
    this.post.dispose();
  }
}
