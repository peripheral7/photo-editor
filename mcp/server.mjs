#!/usr/bin/env node
// 현상실 MCP 서버(stdio) — 편집 엔진(WebGL2)을 headless Chromium 에서 돌려 사진을 고치고 내보낸다.
// stdout 에는 MCP 메시지만 나간다. 기록은 전부 stderr.
import { createServer } from 'node:http'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(HERE, 'dist')
const VERSION = JSON.parse(readFileSync(path.join(HERE, 'package.json'), 'utf8')).version

/** 한 번에 넘겨받는 결과 파일 조각(바이트) */
const CHUNK = 3 * 1024 * 1024
/** 한 번에 다루는 사진 수 끝 */
const BATCH_MAX = 500
/** 사진 한 장(열기 · 그리기)을 기다리는 끝(ms) */
const STEP_TIMEOUT = Number(process.env.HYEONSANGSIL_TIMEOUT_MS) || 10 * 60 * 1000
const SOFTWARE_GL_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css' }

const log = (...a) => process.stderr.write(`[hyeonsangsil-mcp] ${a.map((x) => (x instanceof Error ? x.stack || x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)

if (!existsSync(path.join(DIST, 'catalog.json')) || !existsSync(path.join(DIST, 'index.html'))) {
  log(`빌드된 엔진이 없어요. 먼저 ${HERE} 에서 "npm run build" 를 돌려 주세요. / Engine bundle missing: run "npm run build" in ${HERE}.`)
  process.exit(1)
}
/** 앱(src)의 목록 · 범위 — 빌드가 적어 둔 것 */
const CATALOG = JSON.parse(readFileSync(path.join(DIST, 'catalog.json'), 'utf8'))

// ───────── 경로 ─────────

class UserError extends Error {}

const sameFs = (a, b) => (process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b)

function expand(p) {
  const s = p.trim()
  if (s === '~') return os.homedir()
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2))
  return s
}

function absolute(p, what) {
  const s = expand(p)
  if (!path.isAbsolute(s)) throw new UserError(`${what} must be an absolute path (got "${p}")`)
  return path.resolve(s)
}

/** HYEONSANGSIL_ROOTS 가 있으면 그 안에서만 읽고 쓴다 */
const ROOTS = (process.env.HYEONSANGSIL_ROOTS || '')
  .split(path.delimiter)
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => path.resolve(expand(s)))

async function realRoots() {
  const out = []
  for (const r of ROOTS) {
    try {
      out.push(await fs.realpath(r))
    } catch {
      log(`HYEONSANGSIL_ROOTS 의 폴더를 찾지 못함: ${r}`)
    }
  }
  return out
}

/** real = 실제 경로(링크를 푼 것) */
async function assertAllowed(real, what) {
  if (ROOTS.length === 0) return
  const roots = await realRoots()
  const inside = roots.some((root) => {
    const rel = path.relative(root, real)
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
  })
  if (!inside) throw new UserError(`${what} is outside the allowed folders (HYEONSANGSIL_ROOTS): ${real}`)
}

const extOf = (p) => path.extname(p).slice(1).toLowerCase()

/** 읽을 사진: 절대 경로 · 있는 파일 · 여는 확장자 · 허용 폴더 안 */
async function inputFile(p) {
  const abs = absolute(p, 'path')
  let real
  try {
    real = await fs.realpath(abs)
  } catch {
    throw new UserError(`file not found: ${abs}`)
  }
  const st = await fs.stat(real)
  if (!st.isFile()) throw new UserError(`not a file: ${abs}`)
  if (!CATALOG.extensions.includes(extOf(real))) throw new UserError(`unsupported file type ".${extOf(real)}": ${abs}`)
  await assertAllowed(real, 'path')
  return { path: real, size: st.size, mtimeMs: st.mtimeMs }
}

/** 쓸 폴더: 없으면 만든다(허용 폴더 안에서만) */
async function outputDir(dir) {
  let probe = dir
  // 있는 조상까지 올라가 실제 경로를 본다
  for (;;) {
    try {
      const real = await fs.realpath(probe)
      await assertAllowed(path.join(real, path.relative(probe, dir)), 'output')
      break
    } catch (err) {
      if (err instanceof UserError) throw err
      const up = path.dirname(probe)
      if (up === probe) throw new UserError(`cannot resolve output folder: ${dir}`)
      probe = up
    }
  }
  await fs.mkdir(dir, { recursive: true })
  return fs.realpath(dir)
}

const FORMAT_BY_EXT = Object.fromEntries(CATALOG.formats.flatMap((f) => [[f.ext, f.id], ...(f.id === 'jpeg' ? [['jpeg', f.id]] : [])]))

/** 겹치지 않는 이름으로 빈 파일을 잡는다(덮어쓰지 않는다). nameAt(n) = n 번째 이름 */
async function reserve(dir, nameAt, avoid) {
  for (let n = 1; n < 10000; n++) {
    const file = path.join(dir, await nameAt(n))
    if (avoid.some((a) => sameFs(a, file))) continue
    try {
      const handle = await fs.open(file, 'wx')
      return { file, handle }
    } catch (err) {
      if (err && err.code === 'EEXIST') continue
      throw new UserError(`cannot write to ${file}: ${err.message}`)
    }
  }
  throw new UserError(`too many files with the same name in ${dir}`)
}

// ───────── 엔진(headless Chromium) ─────────

class Engine {
  constructor() {
    this.http = null
    this.origin = ''
    this.browser = null
    this.page = null
    this.opened = null
    this.queue = Promise.resolve()
    this.startMs = 0
    this.softwareGl = process.env.HYEONSANGSIL_SOFTWARE_GL === '1'
  }

  /** 도구 부름을 한 줄로(엔진은 사진 한 장만 들고 있다) */
  run(fn) {
    const next = this.queue.then(fn, fn)
    this.queue = next.catch(() => {})
    return next
  }

  async serve() {
    if (this.http) return
    const server = createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname)
      const file = path.join(DIST, rel === '/' ? 'index.html' : rel)
      if (!file.startsWith(DIST + path.sep) || !existsSync(file)) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' })
      createReadStream(file).pipe(res)
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    this.http = server
    this.origin = `http://127.0.0.1:${server.address().port}`
  }

  async launch() {
    const { chromium } = await import('playwright')
    // 바깥으로는 아무것도 나가지 않게: 이름 풀이 · 프록시를 끄고, 우리 주소 밖 요청은 끊는다
    const args = ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--no-proxy-server']
    if (this.softwareGl) args.push(...SOFTWARE_GL_ARGS)
    let browser
    try {
      browser = await chromium.launch({ headless: true, args, executablePath: process.env.HYEONSANGSIL_CHROMIUM || undefined, channel: process.env.HYEONSANGSIL_CHANNEL || undefined })
    } catch (err) {
      throw new Error(`Chromium 을 띄우지 못했어요. "npx playwright install chromium" 을 돌렸는지 확인해 주세요. / Could not launch Chromium — run "npx playwright install chromium". (${String(err.message).split('\n')[0]})`)
    }
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith(`${this.origin}/`)) return route.continue()
      log(`blocked request: ${url}`)
      return route.abort()
    })
    page.on('pageerror', (e) => log('page error:', e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') log('page console:', m.text().slice(0, 400))
    })
    const gone = () => {
      if (this.browser === browser) this.forget()
    }
    page.on('crash', () => {
      log('engine page crashed')
      gone()
      browser.close().catch(() => {})
    })
    browser.on('disconnected', gone)
    await page.goto(`${this.origin}/index.html`)
    await page.waitForFunction(() => !!window.__hs, null, { timeout: 60000 })
    this.browser = browser
    this.page = page
  }

  forget() {
    this.browser = null
    this.page = null
    this.opened = null
  }

  /** 도구는 한 줄로 서므로 겹쳐 불리지 않는다 */
  async start() {
    if (this.page) return
    const t0 = Date.now()
    await this.serve()
    await this.launch()
    let caps = await this.page.evaluate(() => window.__hs.options())
    if (!caps.webgl2 && !this.softwareGl) {
      // 그래픽 가속이 없는 기기: 소프트웨어 그리기로 다시 띄운다
      log('WebGL2 unavailable — relaunching with software rendering')
      await this.stopBrowser()
      this.softwareGl = true
      await this.launch()
      caps = await this.page.evaluate(() => window.__hs.options())
    }
    if (!caps.webgl2) {
      await this.stopBrowser()
      throw new Error('이 컴퓨터의 Chromium 에서 WebGL2 를 쓸 수 없어요. / WebGL2 is unavailable in Chromium on this machine.')
    }
    this.startMs = Date.now() - t0
    log(`engine ready in ${this.startMs} ms (${caps.glRenderer || 'unknown renderer'})`)
  }

  /** 오래 걸리면 엔진을 내리고 알린다 */
  async guard(promise, what) {
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${Math.round(STEP_TIMEOUT / 1000)} s while ${what}`)), STEP_TIMEOUT)
    })
    try {
      return await Promise.race([promise, timeout])
    } catch (err) {
      if (String(err.message).startsWith('timed out')) await this.stopBrowser()
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  call(fn, arg, what) {
    return this.guard(this.page.evaluate(fn, arg), what)
  }

  async options() {
    await this.start()
    return this.call(() => window.__hs.options(), undefined, 'reading options')
  }

  /** 사진을 엔진에 올린다(같은 파일이면 다시 풀지 않는다) */
  async open(file) {
    await this.start()
    const key = `${file.path}|${file.size}|${file.mtimeMs}`
    if (this.opened?.key === key) return { info: this.opened.info, ms: 0 }
    const t0 = Date.now()
    this.opened = null
    await this.page.setInputFiles('#f', file.path)
    const info = await this.call(() => window.__hs.open(), undefined, `opening ${path.basename(file.path)}`)
    this.opened = { key, info }
    return { info, ms: Date.now() - t0 }
  }

  /** 엔진이 만든 파일을 조각으로 받아 handle 에 쓴다 */
  async pull(bytes, write) {
    for (let at = 0; at < bytes; at += CHUNK) {
      const b64 = await this.call(([o, n]) => window.__hs.chunk(o, n), [at, CHUNK], 'saving')
      await write(Buffer.from(b64, 'base64'))
    }
    await this.page.evaluate(() => window.__hs.release()).catch(() => {})
  }

  async stopBrowser() {
    const b = this.browser
    this.forget()
    if (b) await b.close().catch(() => {})
  }

  async stop() {
    await this.stopBrowser()
    if (this.http) await new Promise((resolve) => this.http.close(resolve))
    this.http = null
  }
}

const engine = new Engine()

// ───────── 입력 규격(범위는 앱 목록에서) ─────────

const num = (r, what) => z.number().min(r.min).max(r.max).describe(`${what} (${r.min}..${r.max}, default ${r.def})`)
const ids = (list) => z.enum(list.map((x) => x.id))

/** 'light.exposure' 들 → { light: { exposure } } */
function sections(ranges) {
  const groups = {}
  for (const [p, r] of Object.entries(ranges)) {
    const [sec, key] = p.split('.')
    ;(groups[sec] ??= {})[key] = num(r, p).optional()
  }
  return Object.fromEntries(Object.entries(groups).map(([sec, shape]) => [sec, z.strictObject(shape).optional()]))
}

const L = CATALOG.limits
const edge = z.number().int().min(L.edge.min).max(L.edge.max)

const sizeSchema = z
  .discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('original') }),
    ...['long_edge', 'short_edge', 'width', 'height'].map((mode) => z.strictObject({ mode: z.literal(mode), value: edge.describe('pixels'), upscale: z.boolean().optional().describe('allow enlarging beyond the original (default false)') })),
    z.strictObject({ mode: z.literal('percent'), value: z.number().min(L.percent.min).max(L.percent.maxUpscale).describe(`percent (${L.percent.min}..${L.percent.max}; up to ${L.percent.maxUpscale} with upscale)`), upscale: z.boolean().optional() }),
    z.strictObject({ mode: z.literal('megapixels'), value: z.number().min(L.megapixels.min).max(L.megapixels.max).describe('megapixel cap') }),
    z.strictObject({ mode: z.literal('pixels'), width: edge, height: edge, fit: z.enum(CATALOG.fits).optional().describe('inside (default, keep ratio, no crop) · cover (fill and crop center) · contain (pad with white)'), upscale: z.boolean().optional() }),
  ])
  .describe('크기 방식(기본 original). 예: {"mode":"long_edge","value":2000} / Output size, default original')

const exportSchema = z
  .strictObject({
    format: ids(CATALOG.formats).optional().describe('파일 형식(기본 jpeg, 또는 output 확장자) / File format; default jpeg or taken from the output extension'),
    quality: z.number().int().min(L.quality.min).max(L.quality.max).optional().describe(`JPEG · WebP quality ${L.quality.min}..${L.quality.max} (default ${L.quality.def})`),
    size: sizeSchema.optional(),
    strip_gps: z.boolean().optional().describe('위치 정보(GPS)를 뺀다(기본 true) / Remove GPS location (default true)'),
    keep_exif: z.boolean().optional().describe('촬영 정보(EXIF)를 넣는다 — JPEG 만(기본 true) / Keep shooting info, JPEG only (default true)'),
  })
  .describe('내보내기 설정 / Export settings')

const editShape = {
  auto: z
    .strictObject({ concept: ids(CATALOG.concepts).describe(`자동조정 콘셉트 / Auto concept: ${CATALOG.concepts.map((c) => `${c.id} (${c.name.ko})`).join(', ')}`), strength: num(CATALOG.autoStrength, 'strength').optional() })
    .optional()
    .describe('자동조정 — 사진을 분석해 밝기 · 색을 맞춘다 / Auto adjust from image analysis'),
  look: z
    .strictObject({ id: ids(CATALOG.looks).describe('필터 id(list_options 의 looks) / Look id from list_options'), amount: num(CATALOG.lookAmount, 'amount').optional() })
    .optional()
    .describe('필터(룩) / Film-style look'),
  adjust: z.strictObject(sections(CATALOG.adjust)).optional().describe('손 조정 — auto 뒤에 그 값으로 바꿔 넣는다(더하지 않는다). exposure 는 EV / Manual values, set after auto (replace, not add)'),
  grain: z
    .strictObject({ amount: num(CATALOG.grain.amount, 'amount').optional(), size: num(CATALOG.grain.size, 'size').optional(), rough: num(CATALOG.grain.rough, 'roughness').optional(), color: z.boolean().optional().describe('color grain (default false = mono)') })
    .optional()
    .describe('필름 그레인 / Film grain'),
  geometry: z
    .strictObject({
      rotate90: z.number().int().min(0).max(3).optional().describe('시계 방향 90도 횟수 / Clockwise quarter turns'),
      flip_h: z.boolean().optional(),
      flip_v: z.boolean().optional(),
      straighten: num(CATALOG.geometry.straighten, 'degrees, positive = clockwise').optional(),
      vertical: num(CATALOG.geometry.vertical, 'vertical perspective degrees; negative fixes buildings narrowing upward').optional(),
      horizontal: num(CATALOG.geometry.horizontal, 'horizontal perspective degrees').optional(),
      upright: z.enum(['level', 'auto']).optional().describe('자동 반듯하게: level 수평만 · auto 수평 + 약한 원근. 선을 못 찾으면 그대로 / Auto straighten from detected lines'),
      crop_aspect: z
        .string()
        .regex(/^(original|\d+(\.\d+)?:\d+(\.\d+)?)$/)
        .optional()
        .describe('가운데 자르기 비율 "original" · "1:1" · "4:5" · "16:9" … / Centered crop ratio'),
    })
    .optional()
    .describe('돌리기 · 기울임 · 원근 · 자르기. 기울이면 빈 곳이 없게 가운데를 자른다 / Rotate, straighten, perspective, crop'),
}

const pathField = z.string().min(1).describe('사진 파일의 절대 경로 / Absolute path of the photo')

const SUPPORTED = `${CATALOG.extensions.length} extensions incl. JPEG, PNG, WebP, HEIC, TIFF and RAW (NEF, CR2, CR3, ARW, DNG, RAF, ORF, RW2 …)`

// ───────── 도구 ─────────

const text = (obj) => ({ type: 'text', text: JSON.stringify(obj, null, 1) })

/** 도구 몸통: 엔진 줄에 세우고, 실패는 isError 로 */
function tool(fn) {
  return async (args, extra) => {
    try {
      return await engine.run(() => fn(args, extra))
    } catch (err) {
      if (!(err instanceof UserError)) log('tool failed:', err)
      return { isError: true, content: [{ type: 'text', text: String(err?.message || err).split('\n')[0] }] }
    }
  }
}

function pickEdit(args) {
  const job = {}
  for (const k of ['auto', 'look', 'adjust', 'grain', 'geometry']) if (args[k] !== undefined) job[k] = args[k]
  return job
}

/** 한 장: 열고 · 그리고 · 쓴다. target = { file?: 준 경로, dir?: 준 폴더 } */
async function editOne(src, args, target, avoid) {
  const job = pickEdit(args)
  const exp = { ...(args.export || {}) }
  let wantDir = target.dir ?? path.dirname(src.path)
  let wantName = null
  if (target.file) {
    const fmt = FORMAT_BY_EXT[extOf(target.file)]
    if (!fmt) throw new UserError(`output must end in one of: ${Object.keys(FORMAT_BY_EXT).map((e) => `.${e}`).join(', ')}`)
    if (exp.format && exp.format !== fmt) throw new UserError(`output extension ".${extOf(target.file)}" does not match export.format "${exp.format}"`)
    exp.format = fmt
    wantDir = path.dirname(target.file)
    wantName = path.basename(target.file)
  }
  job.export = exp
  const dir = await outputDir(wantDir)
  const opened = await engine.open(src)
  const t1 = Date.now()
  const r = await engine.call(([j]) => window.__hs.render(j, 'export'), [job], `rendering ${path.basename(src.path)}`)
  const renderMs = Date.now() - t1
  const t2 = Date.now()
  const nameAt = (n) => (wantName ? (n === 1 ? wantName : engine.page.evaluate(([name, k]) => window.__hs.numbered(name, k), [wantName, n])) : engine.page.evaluate(([name, f, k]) => window.__hs.name(name, f, k), [path.basename(src.path), r.format, n]))
  const { file, handle } = await reserve(dir, nameAt, [src.path, ...avoid])
  try {
    await engine.pull(r.bytes, (buf) => handle.write(buf))
    await handle.close()
  } catch (err) {
    await handle.close().catch(() => {})
    await fs.unlink(file).catch(() => {})
    throw err
  }
  return {
    source: src.path,
    output: file,
    ...(wantName && path.basename(file) !== wantName ? { renamed: 'the requested name already existed, so a number was added' } : {}),
    width: r.width,
    height: r.height,
    bytes: r.bytes,
    format: r.format,
    ...(r.quality ? { quality: r.quality } : {}),
    ...(r.size_note !== 'none' ? { size_note: r.size_note === 'noUpscale' ? 'kept smaller than requested (upscale is off)' : 'capped at the size limit' } : {}),
    source_size: { width: opened.info.width, height: opened.info.height },
    exif_kept: r.exif,
    gps_kept: r.gps,
    applied: r.applied,
    timing_ms: { open: opened.ms, render: renderMs, save: Date.now() - t2 },
  }
}

/** '*.nef' 같은 이름 무늬 → 정규식(대소문자 무시). * ? {a,b} */
function globRegex(pattern) {
  let re = ''
  let depth = 0
  for (const ch of pattern) {
    if (ch === '*') re += '.*'
    else if (ch === '?') re += '.'
    else if (ch === '{') {
      re += '(?:'
      depth++
    } else if (ch === '}' && depth > 0) {
      re += ')'
      depth--
    } else if (ch === ',' && depth > 0) re += '|'
    else re += ch.replace(/[.+^$()|[\]\\{}]/g, '\\$&')
  }
  if (depth !== 0) throw new UserError(`bad pattern: ${pattern}`)
  return new RegExp(`^${re}$`, 'i')
}

/** 이 서버가 만든 결과 이름(<이름>_edit · <이름>_edit-2)인가 */
const OWN_OUTPUT = new RegExp(`${CATALOG.suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-\\d+)?$`, 'i')

async function listFolder(folder, pattern, recursive) {
  const abs = absolute(folder, 'folder')
  let root
  try {
    root = await fs.realpath(abs)
  } catch {
    throw new UserError(`folder not found: ${abs}`)
  }
  if (!(await fs.stat(root)).isDirectory()) throw new UserError(`not a folder: ${abs}`)
  await assertAllowed(root, 'folder')
  const match = pattern ? globRegex(pattern) : null
  const found = []
  const skipped = []
  const walk = async (dir) => {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (recursive && !e.name.startsWith('.')) await walk(full)
        continue
      }
      if (!e.isFile() || e.name.startsWith('.')) continue
      if (!CATALOG.extensions.includes(extOf(e.name))) continue
      if (match && !match.test(e.name)) continue
      if (OWN_OUTPUT.test(path.basename(e.name, path.extname(e.name)))) {
        skipped.push({ path: full, reason: `looks like an earlier result (${CATALOG.suffix})` })
        continue
      }
      found.push(full)
    }
  }
  await walk(root)
  return { found, skipped }
}

const server = new McpServer({ name: 'hyeonsangsil', version: VERSION }, { instructions: '현상실 사진 편집 엔진. 원본은 바꾸지 않고 결과를 새 파일로 쓴다. 처음 부를 때 브라우저 엔진을 띄우느라 몇 초 걸린다. / Hyeonsangsil photo editing engine. Originals are never modified; results are written as new files. The first call takes a few seconds to start the engine.' })

server.registerTool(
  'list_options',
  {
    title: '고를 수 있는 값 / Options',
    description: '자동조정 콘셉트 · 필터(룩) · 내보내기 형식 · 크기 방식 · 조정 범위 목록을 돌려준다.\nLists auto-adjust concepts, looks (filters), export formats, size modes and adjustment ranges.',
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  tool(async () => {
    const o = await engine.options()
    return {
      content: [
        text({
          auto_concepts: o.concepts.map((c) => ({ id: c.id, name: c.name, desc: c.desc })),
          default_concept: o.defaultConcept,
          auto_strength: o.autoStrength,
          look_groups: o.lookGroups,
          looks: o.looks.map((l) => ({ id: l.id, group: l.group, name: l.name })),
          look_amount: o.lookAmount,
          export_formats: o.formats.map((f) => ({ id: f.id, ext: f.ext, label: f.label, lossy: f.lossy })),
          size_modes: Object.entries(o.sizeModes).map(([id, m]) => ({ id, ko: m.ko, en: m.en, needs: m.needs })),
          size_fits: o.fits,
          export_limits: o.limits,
          adjust_ranges: o.adjust,
          grain_ranges: o.grain,
          geometry_ranges: o.geometry,
          input_extensions: o.extensions,
          output_suffix: o.suffix,
          engine: { renderer: o.glRenderer, max_texture: o.maxTextureSize, software_gl: engine.softwareGl, start_ms: engine.startMs },
        }),
      ],
    }
  }),
)

server.registerTool(
  'inspect_photo',
  {
    title: '사진 정보 / Inspect photo',
    description: `사진의 크기 · 형식 · 촬영 정보(ISO · 셔터 · 조리개 · 렌즈 · 날짜) · 위치 정보 유무 · 밝기 분포(p05/p50/p95)를 돌려준다. 위치 좌표는 돌려주지 않는다.\nReturns size, format, shooting info, whether GPS is present (never the coordinates) and a luminance summary. Reads ${SUPPORTED}.`,
    inputSchema: z.strictObject({ path: pathField }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  tool(async ({ path: p }) => {
    const src = await inputFile(p)
    const opened = await engine.open(src)
    const info = await engine.call(() => window.__hs.inspect(), undefined, 'inspecting')
    return { content: [text({ path: src.path, ...info, timing_ms: { open: opened.ms } })] }
  }),
)

server.registerTool(
  'edit_photo',
  {
    title: '사진 편집 · 내보내기 / Edit and export',
    description: `사진 한 장을 고쳐 새 파일로 내보낸다(자동조정 · 필터 · 손 조정 · 그레인 · 돌리기/원근/자르기 · 크기/형식). 원본은 바꾸지 않고, 같은 이름이 있으면 번호를 붙인다. output 이 없으면 원본 옆 <이름>${CATALOG.suffix}.<확장자>.\nEdits one photo and exports a new file. The original is never modified and existing files are never overwritten (a number is added). Without output, writes <name>${CATALOG.suffix}.<ext> next to the original.`,
    inputSchema: z.strictObject({ path: pathField, output: z.string().min(1).optional().describe('저장할 절대 경로(확장자가 형식을 정한다) / Absolute output path; its extension picks the format'), ...editShape, export: exportSchema.optional() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  tool(async (args) => {
    const src = await inputFile(args.path)
    const target = args.output ? { file: absolute(args.output, 'output') } : {}
    return { content: [text(await editOne(src, args, target, []))] }
  }),
)

server.registerTool(
  'batch_edit',
  {
    title: '여러 장 편집 · 내보내기 / Batch edit',
    description: `여러 장을 같은 설정으로 고쳐 내보낸다. paths(파일 목록) 또는 folder(+ pattern 예 "*.NEF") 가운데 하나를 준다. 자동조정은 사진마다 따로 분석한다. 파일별 결과와 실패 까닭을 돌려준다. 한 번에 ${BATCH_MAX}장까지.\nEdits many photos with the same settings. Give either paths or folder (+ pattern such as "*.NEF"). Auto adjust analyses each photo separately. Returns per-file results and failure reasons. Up to ${BATCH_MAX} photos per call.`,
    inputSchema: z.strictObject({
      paths: z.array(pathField).min(1).max(BATCH_MAX).optional().describe('사진 절대 경로 목록 / Absolute photo paths'),
      folder: z.string().min(1).optional().describe('사진 폴더의 절대 경로 / Absolute folder path'),
      pattern: z.string().min(1).max(200).optional().describe('파일 이름 무늬(대소문자 무시): "*.NEF" · "DSC_00??.*" · "*.{jpg,heic}". 없으면 열 수 있는 사진 전부 / File name glob, case-insensitive; default all supported photos'),
      recursive: z.boolean().optional().describe('아래 폴더까지(기본 false) / Include subfolders (default false)'),
      output_dir: z.string().min(1).optional().describe('결과를 모을 폴더의 절대 경로(없으면 만든다). 없으면 각 원본 옆 / Absolute folder for results (created if missing); default next to each original'),
      ...editShape,
      export: exportSchema.optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  tool(async (args, extra) => {
    if (!!args.paths === !!args.folder) throw new UserError('give exactly one of "paths" or "folder"')
    if (args.paths && (args.pattern || args.recursive)) throw new UserError('"pattern" and "recursive" only apply to "folder"')
    let list
    let skipped = []
    if (args.folder) {
      const r = await listFolder(args.folder, args.pattern, !!args.recursive)
      list = r.found
      skipped = r.skipped
      if (list.length === 0) throw new UserError(`no matching photos in ${args.folder}${args.pattern ? ` for "${args.pattern}"` : ''}`)
      if (list.length > BATCH_MAX) throw new UserError(`${list.length} photos match — narrow the pattern to ${BATCH_MAX} or fewer per call`)
    } else list = args.paths
    const dir = args.output_dir ? absolute(args.output_dir, 'output_dir') : undefined
    const token = extra?._meta?.progressToken
    const results = []
    const failed = []
    const t0 = Date.now()
    let cancelled = false
    for (let i = 0; i < list.length; i++) {
      if (extra?.signal?.aborted) {
        cancelled = true
        break
      }
      if (token !== undefined) await extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: i, total: list.length, message: path.basename(list[i]) } }).catch(() => {})
      try {
        const src = await inputFile(list[i])
        const r = await editOne(src, args, { dir }, [])
        results.push({ source: r.source, output: r.output, width: r.width, height: r.height, bytes: r.bytes, exif_kept: r.exif_kept, gps_kept: r.gps_kept, applied: r.applied, ms: r.timing_ms.open + r.timing_ms.render + r.timing_ms.save })
      } catch (err) {
        if (!(err instanceof UserError)) log(`batch: ${list[i]} failed:`, err)
        failed.push({ source: list[i], reason: String(err?.message || err).split('\n')[0] })
      }
    }
    if (token !== undefined) await extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: results.length + failed.length, total: list.length } }).catch(() => {})
    return { content: [text({ total: list.length, saved: results.length, failed_count: failed.length, ...(cancelled ? { cancelled: true } : {}), total_ms: Date.now() - t0, results, failed, ...(skipped.length ? { skipped } : {}) })], isError: results.length === 0 }
  }),
)

server.registerTool(
  'preview_photo',
  {
    title: '미리보기 / Preview',
    description: `편집 결과를 긴 변 ${CATALOG.previewEdge} 이하 JPEG 그림으로 돌려준다(파일은 쓰지 않는다). 설정 없이 부르면 원본 그대로를 본다.\nReturns the edited result as a JPEG image (long edge ≤ ${CATALOG.previewEdge}) so you can look at it; writes nothing. With no settings it shows the unedited photo.`,
    inputSchema: z.strictObject({ path: pathField, ...editShape }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  tool(async (args) => {
    const src = await inputFile(args.path)
    const opened = await engine.open(src)
    const t1 = Date.now()
    const r = await engine.call(([j]) => window.__hs.render(j, 'preview'), [pickEdit(args)], 'rendering the preview')
    const parts = []
    await engine.pull(r.bytes, (buf) => parts.push(buf))
    return {
      content: [
        { type: 'image', data: Buffer.concat(parts).toString('base64'), mimeType: r.mime },
        text({ source: src.path, preview: { width: r.width, height: r.height, bytes: r.bytes }, edited_size: { width: r.edited_width, height: r.edited_height }, applied: r.applied, timing_ms: { open: opened.ms, render: Date.now() - t1 } }),
      ],
    }
  }),
)

// ───────── 시작 · 끝 ─────────

let closing = false
async function shutdown(code = 0) {
  if (closing) return
  closing = true
  await engine.stop().catch(() => {})
  process.exit(code)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
process.stdin.on('end', () => shutdown(0))
process.stdin.on('close', () => shutdown(0))

const transport = new StdioServerTransport()
transport.onclose = () => shutdown(0)
await server.connect(transport)
log(`ready (v${VERSION})${ROOTS.length ? ` — allowed folders: ${ROOTS.join(', ')}` : ''}`)
