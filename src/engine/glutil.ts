// WebGL2 도우미 — 프로그램 · 텍스처 · 그리는 판
import { floatsToHalf } from './half'
import type { UValue } from './uniforms'

type GL = WebGL2RenderingContext

export interface Program {
  prog: WebGLProgram
  /** 이름 → 위치 · 종류(없는 이름은 null) */
  info: Map<string, { loc: WebGLUniformLocation; type: number } | null>
}

function compile(gl: GL, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type)
  if (!sh) throw new Error(`engine: shader 를 만들 수 없다(${label})`)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh) ?? ''
    const m = /ERROR: \d+:(\d+)/.exec(log)
    const lines = src.split('\n')
    const at = m ? Number(m[1]) : 0
    const near = at ? lines.slice(Math.max(0, at - 3), at + 2).map((l, i) => `${Math.max(1, at - 2) + i}: ${l}`).join('\n') : ''
    gl.deleteShader(sh)
    throw new Error(`engine: shader 컴파일 실패(${label})\n${log}\n${near}`)
  }
  return sh
}

export function createProgram(gl: GL, vs: string, fs: string, label: string): Program {
  const prog = gl.createProgram()
  if (!prog) throw new Error(`engine: program 을 만들 수 없다(${label})`)
  const v = compile(gl, gl.VERTEX_SHADER, vs, `${label} vs`)
  const f = compile(gl, gl.FRAGMENT_SHADER, fs, `${label} fs`)
  gl.attachShader(prog, v)
  gl.attachShader(prog, f)
  gl.linkProgram(prog)
  gl.deleteShader(v)
  gl.deleteShader(f)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getProgramInfoLog(prog) ?? ''
    gl.deleteProgram(prog)
    throw new Error(`engine: program 링크 실패(${label})\n${log}`)
  }
  const info: Program['info'] = new Map()
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < n; i++) {
    const a = gl.getActiveUniform(prog, i)
    if (!a) continue
    const name = a.name.replace(/\[0\]$/, '')
    const loc = gl.getUniformLocation(prog, a.name)
    if (loc) info.set(name, { loc, type: a.type })
  }
  return { prog, info }
}

/** 이름으로 값 넣기. 그 변형에 없는 이름은 건너뛴다 */
export function setUniforms(gl: GL, p: Program, values: Record<string, UValue>): void {
  for (const name in values) {
    const u = p.info.get(name)
    if (!u) continue
    const v = values[name]
    switch (u.type) {
      case gl.FLOAT:
        gl.uniform1f(u.loc, typeof v === 'number' ? v : v[0])
        break
      case gl.FLOAT_VEC2:
        gl.uniform2fv(u.loc, v as number[])
        break
      case gl.FLOAT_VEC3:
        gl.uniform3fv(u.loc, v as number[])
        break
      case gl.FLOAT_VEC4:
        gl.uniform4fv(u.loc, v as number[])
        break
      case gl.FLOAT_MAT3:
        gl.uniformMatrix3fv(u.loc, false, v as number[])
        break
      case gl.INT:
      case gl.BOOL:
        gl.uniform1i(u.loc, typeof v === 'number' ? v : v[0])
        break
      case gl.INT_VEC2:
        gl.uniform2iv(u.loc, v as Int32Array)
        break
      default:
        break
    }
  }
}

export function setSampler(gl: GL, p: Program, name: string, unit: number, target: number, tex: WebGLTexture | null): void {
  const u = p.info.get(name)
  if (!u) return
  gl.activeTexture(gl.TEXTURE0 + unit)
  gl.bindTexture(target, tex)
  gl.uniform1i(u.loc, unit)
}

export function makeTexture(gl: GL, filter: number, wrap: number = gl.CLAMP_TO_EDGE): WebGLTexture {
  const tex = gl.createTexture()
  if (!tex) throw new Error('engine: texture 를 만들 수 없다')
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return tex
}

/** 실수 RGBA 자료를 텍스처로. full=true 이고 선형 보간이 되면 32비트, 아니면 half */
export function uploadFloat(gl: GL, tex: WebGLTexture, w: number, h: number, data: Float32Array, full: boolean): void {
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  if (full) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data)
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, floatsToHalf(data))
}

export interface Target {
  fbo: WebGLFramebuffer
  tex: WebGLTexture
  width: number
  height: number
  format: number
}

/** 색 텍스처 하나가 붙은 그리는 판 */
export function makeTarget(gl: GL, w: number, h: number, format: number, filter: number = gl.LINEAR): Target {
  const tex = makeTexture(gl, filter)
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h)
  const fbo = gl.createFramebuffer()
  if (!fbo) throw new Error('engine: framebuffer 를 만들 수 없다')
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  if (!ok && !gl.isContextLost()) {
    gl.deleteFramebuffer(fbo)
    gl.deleteTexture(tex)
    throw new Error(`engine: 그리는 판을 쓸 수 없다(format 0x${format.toString(16)})`)
  }
  return { fbo, tex, width: w, height: h, format }
}

export function freeTarget(gl: GL, t: Target | null): void {
  if (!t) return
  gl.deleteFramebuffer(t.fbo)
  gl.deleteTexture(t.tex)
}

/** 크기 · 형식이 같으면 그대로, 다르면 다시 만든다 */
export function ensureTarget(gl: GL, t: Target | null, w: number, h: number, format: number, filter: number = gl.LINEAR): Target {
  if (t && t.width === w && t.height === h && t.format === format) return t
  freeTarget(gl, t)
  return makeTarget(gl, w, h, format, filter)
}

/** 실수 판에 그릴 수 있는지 실제로 만들어 본다 */
export function probeFloatTargets(gl: GL): boolean {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return false
  try {
    freeTarget(gl, makeTarget(gl, 4, 4, gl.RGBA16F))
    return true
  } catch {
    return false
  }
}
