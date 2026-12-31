// Small WebGL2 toolkit shared by every piece in the series: context creation,
// programs with cached uniform locations, render targets and ping-pong pairs,
// and a full-screen triangle for image-space passes.

export interface GLCaps {
  /** RGBA32F / RG32F / R32F can be rendered to. */
  floatRender: boolean;
  /** Blending into 32-bit float targets is allowed. */
  floatBlend: boolean;
  /** 32-bit float textures can be sampled with LINEAR filtering. */
  floatLinear: boolean;
}

export function createContext(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  attrs: WebGLContextAttributes = {},
): { gl: WebGL2RenderingContext; caps: GLCaps } {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
    ...attrs,
  }) as WebGL2RenderingContext | null;
  if (!gl) throw new Error('WebGL2 is not available in this browser.');
  const caps: GLCaps = {
    floatRender: !!gl.getExtension('EXT_color_buffer_float'),
    floatBlend: !!gl.getExtension('EXT_float_blend'),
    floatLinear: !!gl.getExtension('OES_texture_float_linear'),
  };
  if (!caps.floatRender && !gl.getExtension('EXT_color_buffer_half_float')) {
    throw new Error('This GPU cannot render to floating-point textures.');
  }
  return { gl, caps };
}

/** Header for every fragment shader in the series. */
export const GLSL_PRECISION = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const FULLSCREEN_VS = /* glsl */ `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // One oversized triangle covers the viewport; no vertex buffers needed.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export class Program {
  readonly program: WebGLProgram;
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();

  constructor(
    readonly gl: WebGL2RenderingContext,
    vertexSrc: string,
    fragmentSrc: string,
    readonly name = 'program',
  ) {
    const vs = compile(gl, gl.VERTEX_SHADER, vertexSrc, name);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentSrc, name);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Link failed (${name}): ${gl.getProgramInfoLog(program)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = program;
  }

  use(): this {
    this.gl.useProgram(this.program);
    return this;
  }

  loc(name: string): WebGLUniformLocation | null {
    let l = this.uniforms.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.program, name);
      this.uniforms.set(name, l);
    }
    return l;
  }

  int(name: string, v: number): this {
    this.gl.uniform1i(this.loc(name), v);
    return this;
  }
  float(name: string, v: number): this {
    this.gl.uniform1f(this.loc(name), v);
    return this;
  }
  vec2(name: string, x: number, y: number): this {
    this.gl.uniform2f(this.loc(name), x, y);
    return this;
  }
  vec3(name: string, v: ArrayLike<number>): this {
    this.gl.uniform3f(this.loc(name), v[0], v[1], v[2]);
    return this;
  }
  vec4(name: string, x: number, y: number, z: number, w: number): this {
    this.gl.uniform4f(this.loc(name), x, y, z, w);
    return this;
  }
  vec3v(name: string, data: Float32Array): this {
    this.gl.uniform3fv(this.loc(name), data);
    return this;
  }
  vec4v(name: string, data: Float32Array): this {
    this.gl.uniform4fv(this.loc(name), data);
    return this;
  }
  ivec(name: string, data: Int32Array): this {
    this.gl.uniform1iv(this.loc(name), data);
    return this;
  }
  /** Bind a texture to a unit and point the sampler uniform at it. */
  tex(name: string, texture: WebGLTexture, unit: number): this {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.loc(name), unit);
    return this;
  }

  dispose(): void {
    this.gl.deleteProgram(this.program);
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string, name: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    const numbered = src
      .split('\n')
      .map((l, i) => `${String(i + 1).padStart(4)}: ${l}`)
      .join('\n');
    gl.deleteShader(shader);
    throw new Error(`Compile failed (${name}): ${log}\n${numbered}`);
  }
  return shader;
}

export interface TargetFormat {
  internalFormat: number;
  format: number;
  type: number;
  filter: number;
}

/** Pick float formats: 32-bit when renderable, otherwise half float. */
export function formats(gl: WebGL2RenderingContext, caps: GLCaps) {
  const full = caps.floatRender;
  const f32 = (internal32: number, internal16: number, format: number): TargetFormat => ({
    internalFormat: full ? internal32 : internal16,
    format,
    type: full ? gl.FLOAT : gl.HALF_FLOAT,
    filter: gl.NEAREST,
  });
  const half = (internal: number, format: number): TargetFormat => ({
    internalFormat: internal,
    format,
    type: gl.HALF_FLOAT,
    filter: gl.LINEAR,
  });
  return {
    /** Simulation state: exact values, read with texelFetch. */
    r32: f32(gl.R32F, gl.R16F, gl.RED),
    rg32: f32(gl.RG32F, gl.RG16F, gl.RG),
    rgba32: f32(gl.RGBA32F, gl.RGBA16F, gl.RGBA),
    /** Display-side buffers: filterable half float. */
    rgba16: half(gl.RGBA16F, gl.RGBA),
    r16: half(gl.R16F, gl.RED),
    /** Accumulation buffer that is blended into: 32F only when float blending exists. */
    accum: caps.floatRender && caps.floatBlend
      ? { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: caps.floatLinear ? gl.LINEAR : gl.NEAREST }
      : half(gl.RGBA16F, gl.RGBA),
  };
}

export class Target {
  readonly texture: WebGLTexture;
  readonly fbo: WebGLFramebuffer;

  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly width: number,
    readonly height: number,
    readonly fmt: TargetFormat,
    textures?: WebGLTexture[],
  ) {
    this.texture = textures?.[0] ?? makeTexture(gl, width, height, fmt);
    this.fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    const all = textures ?? [this.texture];
    all.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(all.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  bind(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }

  clear(r = 0, g = 0, b = 0, a = 0): void {
    const gl = this.gl;
    this.bind();
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Upload raw data (length must match width*height*channels). */
  upload(data: Float32Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    // Half-float targets still accept FLOAT uploads in WebGL2.
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, this.fmt.format, gl.FLOAT, data);
  }

  /** Read back as RGBA float (the only float readback combo WebGL2 guarantees). */
  readRGBA(attachment = 0): Float32Array {
    const gl = this.gl;
    const out = new Float32Array(this.width * this.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + attachment);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.FLOAT, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  }

  dispose(): void {
    this.gl.deleteFramebuffer(this.fbo);
    this.gl.deleteTexture(this.texture);
  }
}

export function makeTexture(gl: WebGL2RenderingContext, w: number, h: number, fmt: TargetFormat): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, fmt.filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, fmt.filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texStorage2D(gl.TEXTURE_2D, 1, fmt.internalFormat, w, h);
  return tex;
}

/** A read/write pair of targets swapped after each pass. */
export class PingPong {
  read: Target;
  write: Target;
  constructor(gl: WebGL2RenderingContext, w: number, h: number, fmt: TargetFormat) {
    this.read = new Target(gl, w, h, fmt);
    this.write = new Target(gl, w, h, fmt);
  }
  get width(): number {
    return this.read.width;
  }
  get height(): number {
    return this.read.height;
  }
  swap(): void {
    const t = this.read;
    this.read = this.write;
    this.write = t;
  }
  clear(): void {
    this.read.clear();
    this.write.clear();
  }
  dispose(): void {
    this.read.dispose();
    this.write.dispose();
  }
}

/** Draw the full-screen triangle into whatever framebuffer is bound. */
export function drawFullscreen(gl: WebGL2RenderingContext): void {
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
