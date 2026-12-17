// The glow's WebGL renderer: one fragment shader, written by hand, drawing
// three soft lights that drift on slow paths. It loads only once a page
// shows a glow and motion is allowed (glow-backdrop.tsx).

import type { Rgb } from './theme-colour'

const VERTEX = `
attribute vec2 v;
void main() { gl_Position = vec4(v, 0.0, 1.0); }
`

const FRAGMENT = `
precision mediump float;
uniform vec2 size;
uniform float time;
uniform float strength;
uniform vec3 first;
uniform vec3 second;

float light(vec2 p, vec2 c, float spread) {
  vec2 d = p - c;
  return exp(-spread * dot(d, d));
}

void main() {
  float aspect = size.x / size.y;
  vec2 p = gl_FragCoord.xy / size;
  p.x *= aspect;
  float t = time;
  float a = light(p, vec2(aspect * (0.3 + 0.18 * sin(t * 0.21)), 0.55 + 0.25 * cos(t * 0.17)), 5.0);
  float b = light(p, vec2(aspect * (0.72 + 0.16 * cos(t * 0.13)), 0.4 + 0.28 * sin(t * 0.19 + 1.0)), 6.0);
  float c = light(p, vec2(aspect * (0.5 + 0.3 * sin(t * 0.11 + 2.0)), 0.62 + 0.2 * sin(t * 0.23)), 9.0);
  float wa = a + 0.6 * c;
  float total = wa + b;
  float alpha = clamp(total * strength, 0.0, 1.0);
  vec3 colour = (first * wa + second * b) / max(total, 0.001);
  gl_FragColor = vec4(colour * alpha, alpha);
}
`

type GlowOptions = {
  colours: [Rgb, Rgb]
  /** How strongly it shows, 0 to 1. */
  strength: number
  /** For a burst: it rises, holds and fades over this many seconds, then calls onDone. */
  burstSeconds?: number
  onDone?: () => void
}

export type Glow = { run: (running: boolean) => void; stop: () => void }

/** Starts the glow on the canvas, or returns undefined without WebGL. */
export function startGlow(canvas: HTMLCanvasElement, options: GlowOptions): Glow | undefined {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: false,
    depth: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
  })
  if (!gl) return undefined
  const program = link(gl)
  if (!program) return undefined

  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  // One triangle that covers the canvas.
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const position = gl.getAttribLocation(program, 'v')
  gl.enableVertexAttribArray(position)
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
  gl.useProgram(program)
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  const [size, time, strength, first, second] = ['size', 'time', 'strength', 'first', 'second'].map(
    uniform
  )
  const [a, b] = options.colours.map((rgb) => rgb.map((channel) => channel / 255) as Rgb)
  gl.uniform3f(first, ...a)
  gl.uniform3f(second, ...b)

  let frame = 0
  let running = false
  let stopped = false
  let elapsed = 0
  let last = 0

  const stop = () => {
    stopped = true
    running = false
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  const draw = (now: number) => {
    frame = 0
    if (!running || stopped) return
    elapsed += Math.min(now - (last || now), 100) / 1000
    last = now
    const burst = options.burstSeconds
    if (burst && elapsed >= burst) {
      stop()
      options.onDone?.()
      return
    }
    // The canvas draws at half its CSS size: a soft glow needs no more.
    const width = Math.max(1, Math.round(canvas.clientWidth / 2))
    const height = Math.max(1, Math.round(canvas.clientHeight / 2))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      gl.viewport(0, 0, width, height)
    }
    gl.uniform2f(size, width, height)
    gl.uniform1f(time, elapsed + 3)
    gl.uniform1f(strength, options.strength * (burst ? burstEnvelope(elapsed / burst) : 1))
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    frame = requestAnimationFrame(draw)
  }

  const run = (next: boolean) => {
    running = next && !stopped
    if (running && !frame) {
      last = 0
      frame = requestAnimationFrame(draw)
    }
  }

  return { run, stop }
}

/** A burst rises in its first fifth, holds, and fades over its last half. */
export function burstEnvelope(progress: number) {
  if (progress <= 0 || progress >= 1) return 0
  if (progress < 0.2) return progress / 0.2
  if (progress < 0.5) return 1
  return (1 - progress) / 0.5
}

function link(gl: WebGLRenderingContext) {
  const program = gl.createProgram()
  if (!program) return undefined
  const shaders = [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const
  for (const [kind, source] of shaders) {
    const shader = gl.createShader(kind)
    if (!shader) return undefined
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return undefined
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : undefined
}
