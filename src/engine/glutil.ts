// WebGL2 도우미 — 프로그램 · 텍스처 · 그리는 판
import { floatsToHalf } from './half'
import type { UValue } from './uniforms'

type GL = WebGL2RenderingContext

export interface Program {
  prog: WebGLProgram
  /** 이름 → 위치 · 종류(없는 이름은 null) */
  info: Map<string, { loc: WebGLUniformLocation; type: number } | null>
}

/** 컴파일 · 링크를 걸어만 둔 프로그램(끝났는지는 programReady 로 묻는다) */
export interface PendingProgram {
  prog: WebGLProgram
  vs: WebGLShader
  fs: WebGLShader
  vsSrc: string
  fsSrc: string
  label: string
}

/** 컴파일 · 링크를 시작만 한다 — 결과를 묻기 전까지는 화면 스레드가 기다리지 않는다 */
export function startProgram(gl: GL, vs: string, fs: string, label: string): PendingProgram {
  const prog = gl.createProgram()
  const v = gl.createShader(gl.VERTEX_SHADER)
  const f = gl.createShader(gl.FRAGMENT_SHADER)
  if (!prog || !v || !f) throw new Error(`engine: program 을 만들 수 없다(${label})`)
  gl.shaderSource(v, vs)
  gl.compileShader(v)
  gl.shaderSource(f, fs)
  gl.compileShader(f)
  gl.attachShader(prog, v)
  gl.attachShader(prog, f)
  gl.linkProgram(prog)
  return { prog, vs: v, fs: f, vsSrc: vs, fsSrc: fs, label }
}

/** 뒤에서 하던 컴파일 · 링크가 끝났는가(KHR_parallel_shader_compile 이 있을 때만 뜻이 있다) */
export function programReady(gl: GL, ext: { COMPLETION_STATUS_KHR: number } | null, p: PendingProgram): boolean {
  if (!ext) return true
  return !!gl.getProgramParameter(p.prog, ext.COMPLETION_STATUS_KHR)
}

function shaderError(gl: GL, sh: WebGLShader, src: string, label: string): Error {
  const log = gl.getShaderInfoLog(sh) ?? ''
  const m = /ERROR: \d+:(\d+)/.exec(log)
  const lines = src.split('\n')
  const at = m ? Number(m[1]) : 0
  const near = at ? lines.slice(Math.max(0, at - 3), at + 2).map((l, i) => `${Math.max(1, at - 2) + i}: ${l}`).join('\n') : ''
  return new Error(`engine: shader 컴파일 실패(${label})\n${log}\n${near}`)
}

/** 걸어 둔 프로그램을 마무리한다(아직 안 끝났으면 여기서 기다린다) */
export function finishProgram(gl: GL, p: PendingProgram): Program {
  const { prog, label } = p
  const linked = gl.getProgramParameter(prog, gl.LINK_STATUS)
  if (!linked && !gl.isContextLost()) {
    // 어느 쪽이 틀렸는지 찾아 알린다
    let err: Error | null = null
    if (!gl.getShaderParameter(p.vs, gl.COMPILE_STATUS)) err = shaderError(gl, p.vs, p.vsSrc, `${label} vs`)
    else if (!gl.getShaderParameter(p.fs, gl.COMPILE_STATUS)) err = shaderError(gl, p.fs, p.fsSrc, `${label} fs`)
    else err = new Error(`engine: program 링크 실패(${label})\n${gl.getProgramInfoLog(prog) ?? ''}`)
    gl.deleteShader(p.vs)
    gl.deleteShader(p.fs)
    gl.deleteProgram(prog)
    throw err
  }
  gl.deleteShader(p.vs)
  gl.deleteShader(p.fs)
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

export function createProgram(gl: GL, vs: string, fs: string, label: string): Program {
  return finishProgram(gl, startProgram(gl, vs, fs, label))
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
