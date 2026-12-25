import { isNeutral, type Look } from "./project";

export type Picture = HTMLVideoElement | HTMLImageElement | VideoFrame | OffscreenCanvas;
export interface Exposure { strength: number; samples: number; sharpHud: boolean }

const LEVELS = [4, 8, 16, 32, 64];
const LONGEST_SHUTTER = 1 / 30;
const LONGEST_GAP = 0.2;

const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  uv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 result;
`;

const LUMA = `${HEAD}
uniform sampler2D image;
uniform vec2 texel;
uniform float reach;
uniform bool color;
float read(vec2 at) {
  vec4 value = texture(image, at);
  return color ? dot(value.rgb, vec3(0.299, 0.587, 0.114)) : value.r;
}
void main() {
  float total = 0.0;
  for (float y = -1.5; y <= 1.5; y += 1.0)
    for (float x = -1.5; x <= 1.5; x += 1.0)
      total += read(uv + vec2(x, y) * reach * texel);
  result = vec4(total / 16.0);
}`;

const MATCH = `${HEAD}
uniform sampler2D current;
uniform sampler2D before;
uniform sampler2D coarse;
uniform vec2 texel;
uniform vec2 coarseTexel;
uniform bool first;
const vec2 TAPS[13] = vec2[](vec2(0, 0), vec2(-1, 0), vec2(1, 0), vec2(0, -1), vec2(0, 1), vec2(-2, -2), vec2(2, -2), vec2(-2, 2), vec2(2, 2), vec2(-3, 0), vec2(3, 0), vec2(0, -3), vec2(0, 3));
float differ(vec2 motion) {
  float total = 0.0;
  for (int index = 0; index < 13; index++) {
    vec2 at = uv + TAPS[index] * texel;
    total += abs(texture(current, at).r - texture(before, at - motion).r);
  }
  return total / 13.0;
}
void main() {
  vec2 best = vec2(0.0);
  float lowest = differ(best) - 0.002;
  if (first) {
    for (float y = -5.0; y <= 5.0; y += 1.0)
      for (float x = -6.0; x <= 6.0; x += 1.0) {
        vec2 motion = vec2(x, y) * texel;
        float cost = differ(motion) + 0.0006 * length(vec2(x, y));
        if (cost < lowest) { lowest = cost; best = motion; }
      }
  } else {
    for (int index = 0; index < 5; index++) {
      vec2 near = index == 0 ? vec2(0.0) : vec2(index < 3 ? -1.0 : 1.0, (index & 1) == 0 ? -1.0 : 1.0) * coarseTexel;
      vec2 motion = texture(coarse, uv + near).xy;
      float cost = differ(motion);
      if (cost < lowest) { lowest = cost; best = motion; }
    }
  }
  float stride = 1.0;
  for (int turn = 0; turn < 4; turn++) {
    vec2 center = best;
    for (float y = -1.0; y <= 1.0; y += 1.0)
      for (float x = -1.0; x <= 1.0; x += 1.0) {
        if (x == 0.0 && y == 0.0) continue;
        vec2 motion = center + vec2(x, y) * texel * stride;
        float cost = differ(motion) + 0.0002;
        if (cost < lowest) { lowest = cost; best = motion; }
      }
    stride *= 0.5;
  }
  result = vec4(best, max(lowest, 0.0), 1.0);
}`;

const SMOOTH = `${HEAD}
uniform sampler2D motion;
uniform vec2 texel;
void main() {
  vec3 total = vec3(0.0);
  float weights = 0.0;
  for (float y = -2.0; y <= 2.0; y += 1.0)
    for (float x = -2.0; x <= 2.0; x += 1.0) {
      vec3 value = texture(motion, uv + vec2(x, y) * texel).xyz;
      float weight = exp(-(x * x + y * y) / 5.0) / (0.01 + value.z);
      total += value * weight;
      weights += weight;
    }
  result = vec4(total / weights, 1.0);
}`;

const FINISH = `${HEAD}
uniform sampler2D image;
uniform sampler2D before;
uniform sampler2D motion;
uniform vec2 texel;
uniform float shutter;
uniform int samples;
uniform bool sharpHud;
uniform float exposure, contrast, saturation, warmth, tint, fade, sharpness, vignette, grain, seed;
float noise(vec2 at) { return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715)))); }
float stillness() {
  float change = 0.0;
  for (float y = -1.0; y <= 1.0; y += 1.0)
    for (float x = -1.0; x <= 1.0; x += 1.0) {
      vec2 at = uv + vec2(x, y) * texel;
      change = max(change, length(texture(image, at).rgb - texture(before, at).rgb));
    }
  return 1.0 - smoothstep(0.02, 0.07, change);
}
void main() {
  vec3 color = texture(image, uv).rgb;
  if (shutter > 0.0) {
    vec3 found = texture(motion, clamp(uv, 0.05, 0.95)).xyz;
    vec2 path = found.xy * shutter * (1.0 - smoothstep(0.1, 0.22, found.z));
    float span = length(path);
    if (span > 0.14) path *= 0.14 / span;
    if (sharpHud) path *= 1.0 - stillness();
    if (length(path / texel) > 0.75) {
      vec3 total = vec3(0.0);
      float jitter = noise(gl_FragCoord.xy) - 0.5;
      for (int index = 0; index < samples; index++)
        total += texture(image, uv + path * ((float(index) + 0.5 + jitter) / float(samples) - 0.5)).rgb;
      color = total / float(samples);
    }
  }
  if (sharpness > 0.0) {
    vec3 around = texture(image, uv + vec2(texel.x, 0)).rgb + texture(image, uv - vec2(texel.x, 0)).rgb + texture(image, uv + vec2(0, texel.y)).rgb + texture(image, uv - vec2(0, texel.y)).rgb;
    color += (texture(image, uv).rgb - around * 0.25) * sharpness * 1.6;
  }
  color *= exp2(exposure * 1.5);
  color *= vec3(1.0 + warmth * 0.22, 1.0 - tint * 0.14, 1.0 - warmth * 0.22);
  color = (color - 0.5) * (contrast >= 0.0 ? 1.0 + contrast * 0.9 : 1.0 + contrast * 0.7) + 0.5;
  color = mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, 1.0 + saturation);
  color = mix(color, clamp(color, 0.0, 1.0) * 0.78 + 0.13, fade);
  color *= 1.0 - vignette * 0.85 * smoothstep(0.35, 1.0, length(uv - 0.5) * 1.414);
  color += (fract(sin(dot(gl_FragCoord.xy + seed * 61.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * grain * 0.22;
  result = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

interface Program { handle: WebGLProgram; places: Map<string, WebGLUniformLocation | null> }
interface Target { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }

export class Developer {
  private canvas = new OffscreenCanvas(2, 2);
  private gl: WebGL2RenderingContext | null;
  private luma!: Program;
  private match!: Program;
  private smooth!: Program;
  private finish!: Program;
  private frames: WebGLTexture[] = [];
  private bright: Target[][] = [[], []];
  private flow: Target[] = [];
  private smoothed: Target | null = null;
  private size = [0, 0];
  private held = 0;
  private shown = { clip: "", stamp: -1 };
  private gap = 0;
  private tracksMotion = false;
  private measured = false;

  constructor() {
    this.gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance" });
    const gl = this.gl;
    if (!gl) return;
    this.tracksMotion = !!gl.getExtension("EXT_color_buffer_float") && !!gl.getExtension("OES_texture_float_linear");
    this.luma = this.build(LUMA);
    this.match = this.build(MATCH);
    this.smooth = this.build(SMOOTH);
    this.finish = this.build(FINISH);
  }

  static isNeeded = (look: Look, strength: number) => strength > 0 || !isNeutral(look);

  dispose() {
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl = null;
  }

  isPrimed = (clip: string, stamp: number) => this.shown.clip === clip && this.shown.stamp === stamp && this.gap > 0;

  load(picture: Picture, width: number, height: number, clip: string, stamp: number, speed: number, trackMotion: boolean) {
    const gl = this.gl;
    if (!gl || (clip === this.shown.clip && stamp === this.shown.stamp)) return;
    if (width !== this.size[0] || height !== this.size[1]) this.allocate(gl, width, height);
    const elapsed = (stamp - this.shown.stamp) / speed;
    const follows = trackMotion && this.measured && clip === this.shown.clip && elapsed > 0 && elapsed < LONGEST_GAP;
    this.held = 1 - this.held;
    this.shown = { clip, stamp };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frames[this.held]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    this.gap = follows ? elapsed : 0;
    this.measured = trackMotion && this.tracksMotion;
    if (!this.measured) return;
    this.shrink(gl);
    if (follows) this.track(gl);
  }

  develop(look: Look, exposure: Exposure, targetWidth: number, seed: number): OffscreenCanvas | null {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return null;
    const scale = Math.min(1, targetWidth / this.size[0]);
    const [width, height] = [Math.max(2, Math.round(this.size[0] * scale)), Math.max(2, Math.round(this.size[1] * scale))];
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const shutter = this.gap > 0 && this.smoothed ? ((exposure.strength / 100) * LONGEST_SHUTTER) / this.gap : 0;
    this.use(this.finish, { image: this.frames[this.held], before: this.frames[1 - this.held], motion: this.smoothed?.texture ?? this.frames[this.held] });
    this.pair(this.finish, "texel", 1 / this.size[0], 1 / this.size[1]);
    this.number(this.finish, "shutter", shutter);
    this.whole(this.finish, "samples", exposure.samples);
    this.whole(this.finish, "sharpHud", exposure.sharpHud ? 1 : 0);
    for (const [name, value] of Object.entries(look)) this.number(this.finish, name, value / 100);
    this.number(this.finish, "seed", (seed * 7.13) % 17);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }

  private build(fragment: string): Program {
    const gl = this.gl!;
    const handle = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(handle, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "The effect could not be prepared");
    }
    gl.linkProgram(handle);
    return { handle, places: new Map() };
  }

  private place(program: Program, name: string) {
    if (!program.places.has(name)) program.places.set(name, this.gl!.getUniformLocation(program.handle, name));
    return program.places.get(name) ?? null;
  }

  private number = (program: Program, name: string, value: number) => this.gl!.uniform1f(this.place(program, name), value);
  private whole = (program: Program, name: string, value: number) => this.gl!.uniform1i(this.place(program, name), value);
  private pair = (program: Program, name: string, x: number, y: number) => this.gl!.uniform2f(this.place(program, name), x, y);

  private use(program: Program, textures: Record<string, WebGLTexture>) {
    const gl = this.gl!;
    gl.useProgram(program.handle);
    Object.entries(textures).forEach(([name, texture], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      this.whole(program, name, unit);
    });
  }

  private texture(gl: WebGL2RenderingContext) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return texture;
  }

  private target(gl: WebGL2RenderingContext, width: number, height: number, format: number): Target {
    const texture = this.texture(gl);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, width, height };
  }

  private allocate(gl: WebGL2RenderingContext, width: number, height: number) {
    const old = [...this.bright.flat(), ...this.flow, ...(this.smoothed ? [this.smoothed] : [])];
    old.forEach((target) => { gl.deleteTexture(target.texture); gl.deleteFramebuffer(target.buffer); });
    this.frames.forEach((texture) => gl.deleteTexture(texture));
    this.size = [width, height];
    this.shown = { clip: "", stamp: -1 };
    this.frames = [0, 1].map(() => {
      const texture = this.texture(gl);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      return texture;
    });
    const at = (level: number, format: number) => this.target(gl, Math.max(4, Math.round(width / level)), Math.max(4, Math.round(height / level)), format);
    if (!this.tracksMotion) return;
    this.bright = [0, 1].map(() => LEVELS.map((level) => at(level, gl.R16F)));
    this.flow = LEVELS.map((level) => at(level, gl.RGBA16F));
    this.smoothed = at(LEVELS[0], gl.RGBA16F);
  }

  private fill(gl: WebGL2RenderingContext, target: Target) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private shrink(gl: WebGL2RenderingContext) {
    this.bright[this.held].forEach((target, index) => {
      const from = index === 0 ? null : this.bright[this.held][index - 1];
      this.use(this.luma, { image: from?.texture ?? this.frames[this.held] });
      this.pair(this.luma, "texel", 1 / (from?.width ?? this.size[0]), 1 / (from?.height ?? this.size[1]));
      this.number(this.luma, "reach", from ? 0.5 : 1);
      this.whole(this.luma, "color", from ? 0 : 1);
      this.fill(gl, target);
    });
  }

  private track(gl: WebGL2RenderingContext) {
    for (let level = LEVELS.length - 1; level >= 0; level -= 1) {
      const coarse = this.flow[level + 1];
      const target = this.flow[level];
      this.use(this.match, { current: this.bright[this.held][level].texture, before: this.bright[1 - this.held][level].texture, coarse: (coarse ?? this.bright[this.held][level]).texture });
      this.pair(this.match, "texel", 1 / target.width, 1 / target.height);
      this.pair(this.match, "coarseTexel", 1 / (coarse?.width ?? 1), 1 / (coarse?.height ?? 1));
      this.whole(this.match, "first", coarse ? 0 : 1);
      this.fill(gl, target);
    }
    this.use(this.smooth, { motion: this.flow[0].texture });
    this.pair(this.smooth, "texel", 1 / this.flow[0].width, 1 / this.flow[0].height);
    this.fill(gl, this.smoothed!);
  }
}
