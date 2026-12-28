// 서버를 stdio 로 띄워 도구를 실제로 불러 본다 — node test/smoke.mjs
// 그래픽 카드가 없는 기기는 HYEONSANGSIL_SOFTWARE_GL=1(기본으로 켠다, 끄려면 0). 결과물은 test/out/(git 밖)
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import exifr from '../../node_modules/exifr/dist/full.esm.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const OUT = path.join(HERE, 'out')
const WORK = path.join(OUT, 'work')
const ASSETS = ['tests/assets/scene.jpg', 'tests/decode/assets/scene.dng', 'tests/decode/assets/scene.heic', 'tests/export/assets/gps-le.jpg']

let failures = 0
const check = (ok, what, extra = '') => {
  if (!ok) failures++
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${extra ? ` — ${extra}` : ''}`)
}

/** 파일 머리로 형식 · 크기 */
function probe(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let at = 2
    while (at < buf.length - 9) {
      if (buf[at] !== 0xff) break
      const marker = buf[at + 1]
      const len = buf.readUInt16BE(at + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { format: 'jpeg', height: buf.readUInt16BE(at + 5), width: buf.readUInt16BE(at + 7) }
      at += 2 + len
    }
    return { format: 'jpeg', width: 0, height: 0 }
  }
  if (buf.subarray(1, 4).toString('latin1') === 'PNG') return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    const kind = buf.subarray(12, 16).toString('latin1')
    if (kind === 'VP8X') return { format: 'webp', width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
    if (kind === 'VP8 ') return { format: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L') {
      const b = buf.readUInt32LE(21)
      return { format: 'webp', width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }
    }
  }
  return { format: 'unknown', width: 0, height: 0 }
}

const sha = async (file) => createHash('sha256').update(await fs.readFile(file)).digest('hex')
const gpsOf = async (file) => (await exifr.gps(await fs.readFile(file)).catch(() => undefined)) ?? null

await fs.rm(OUT, { recursive: true, force: true })
await fs.mkdir(WORK, { recursive: true })
const hashes = {}
for (const a of ASSETS) {
  const to = path.join(WORK, path.basename(a))
  await fs.copyFile(path.join(REPO, a), to)
  hashes[to] = await sha(to)
}
const W = (name) => path.join(WORK, name)

const env = { ...process.env, HYEONSANGSIL_SOFTWARE_GL: process.env.HYEONSANGSIL_SOFTWARE_GL ?? '1', HYEONSANGSIL_ROOTS: OUT }
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(HERE, '../server.mjs')], env, stderr: 'pipe' })
let stderr = ''
transport.stderr?.on('data', (d) => (stderr += d))
const client = new Client({ name: 'smoke', version: '0' })
await client.connect(transport)
const pid = transport.pid

const times = {}
async function call(name, args, label = name) {
  const t0 = Date.now()
  const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 600000 })
  times[label] = Date.now() - t0
  const textPart = res.content.find((c) => c.type === 'text')
  let json = null
  try {
    json = textPart ? JSON.parse(textPart.text) : null
  } catch {
    // 오류 글
  }
  return { res, json, text: textPart?.text ?? '', error: !!res.isError }
}
const show = (label, v) => console.log(`\n[${label}] ${times[label] ?? ''} ms\n${typeof v === 'string' ? v : JSON.stringify(v)}`)

try {
  // ── 도구 목록
  const tools = (await client.listTools()).tools
  console.log('tools:', tools.map((t) => t.name).join(', '))
  check(['list_options', 'inspect_photo', 'edit_photo', 'batch_edit', 'preview_photo'].every((n) => tools.some((t) => t.name === n)) && tools.length === 5, '도구 5개')
  check(!/redact|가리기|inpaint/i.test(JSON.stringify(tools)), '도구 설명에 가리기 없음')
  const editTool = tools.find((t) => t.name === 'edit_photo')
  check(editTool.inputSchema.additionalProperties === false, 'edit_photo 입력은 모르는 키를 받지 않음')

  // ── list_options(브라우저를 처음 띄운다)
  const opt = await call('list_options', {})
  show('list_options', { auto_concepts: opt.json.auto_concepts.map((c) => c.id), looks: opt.json.looks.length, look_groups: opt.json.look_groups.map((g) => g.id), export_formats: opt.json.export_formats.map((f) => f.id), size_modes: opt.json.size_modes.map((m) => m.id), engine: opt.json.engine })
  check(opt.json.auto_concepts.some((c) => c.id === 'balanced') && opt.json.looks.length > 10, '콘셉트 · 필터 목록')
  check(opt.json.export_formats.some((f) => f.id === 'jpeg') && opt.json.export_formats.some((f) => f.id === 'png'), '내보내기 형식')

  // ── inspect_photo
  for (const name of ['scene.jpg', 'scene.dng', 'scene.heic', 'gps-le.jpg']) {
    const r = await call('inspect_photo', { path: W(name) }, `inspect ${name}`)
    show(`inspect ${name}`, r.json ?? r.text)
    check(!r.error && r.json.width > 0 && r.json.luminance.p50 >= r.json.luminance.p05, `inspect ${name}`, `${r.json?.width}×${r.json?.height} ${r.json?.format}`)
    if (name === 'gps-le.jpg') {
      check(r.json.has_gps === true, 'gps-le.jpg: has_gps true')
      check(!/latitude|longitude|GPSL/i.test(r.text), 'inspect 는 좌표를 돌려주지 않음')
    } else check(r.json.has_gps === false, `${name}: has_gps false`)
  }
  const orig = await gpsOf(W('gps-le.jpg'))
  check(!!orig, '원본 gps-le.jpg 에는 좌표가 있다(시험 전제)')

  // ── edit_photo: 자동 균형 + 긴 변 800 JPEG
  const e1 = await call('edit_photo', { path: W('scene.jpg'), auto: { concept: 'balanced', strength: 100 }, export: { format: 'jpeg', quality: 90, size: { mode: 'long_edge', value: 800 } } }, 'edit jpg')
  show('edit jpg', e1.json ?? e1.text)
  const p1 = probe(await fs.readFile(e1.json.output))
  check(!e1.error && path.basename(e1.json.output) === 'scene_edit.jpg', '원본 옆 scene_edit.jpg')
  check(p1.format === 'jpeg' && Math.max(p1.width, p1.height) === 800 && p1.width === e1.json.width, 'JPEG · 긴 변 800', `${p1.width}×${p1.height}`)
  check(e1.json.applied.auto?.concept === 'balanced' && !!e1.json.applied.light, '적용 값 요약에 자동조정')
  const e1b = await call('edit_photo', { path: W('scene.jpg'), auto: { concept: 'balanced' }, export: { size: { mode: 'long_edge', value: 800 } } }, 'edit jpg again')
  check(path.basename(e1b.json.output) === 'scene_edit-2.jpg', '같은 이름이 있으면 번호', path.basename(e1b.json.output))
  check(e1b.json.timing_ms.open === 0, '같은 사진은 다시 풀지 않음')

  // ── GPS: 기본은 빼고, strip_gps false 면 남긴다
  const g1 = await call('edit_photo', { path: W('gps-le.jpg') }, 'edit gps default')
  show('edit gps default', g1.json ?? g1.text)
  check(!g1.error && g1.json.exif_kept === true && g1.json.gps_kept === false && (await gpsOf(g1.json.output)) === null, 'strip_gps 기본값: 결과에 위치 없음')
  const g1x = await exifr.parse(await fs.readFile(g1.json.output)).catch(() => null)
  check(!!g1x, '촬영 정보(EXIF)는 남음', g1x ? Object.keys(g1x).slice(0, 6).join(',') : '')
  const g2 = await call('edit_photo', { path: W('gps-le.jpg'), export: { strip_gps: false } }, 'edit gps keep')
  const kept = await gpsOf(g2.json.output)
  check(g2.json.gps_kept === true && !!kept && Math.abs(kept.latitude - orig.latitude) < 1e-6, 'strip_gps false: 위치 남음')
  check(!/latitude|longitude/i.test(g2.text), 'edit 결과 글에 좌표 없음')
  const g3 = await call('edit_photo', { path: W('gps-le.jpg'), export: { keep_exif: false, strip_gps: false } }, 'edit gps noexif')
  check(g3.json.exif_kept === false && (await gpsOf(g3.json.output)) === null, 'keep_exif false: EXIF · 위치 없음')

  // ── RAW(DNG) → PNG, 준 경로로
  const e2 = await call('edit_photo', { path: W('scene.dng'), output: path.join(OUT, 'named', 'raw-out.png'), auto: { concept: 'vivid' }, export: { size: { mode: 'width', value: 640 } } }, 'edit dng')
  show('edit dng', e2.json ?? e2.text)
  const p2 = e2.error ? {} : probe(await fs.readFile(e2.json.output))
  check(!e2.error && p2.format === 'png' && p2.width === 640, 'DNG → PNG 가로 640(형식은 output 확장자)', `${p2.width}×${p2.height}`)

  // ── HEIC → WebP + 필터 + 기울임 + 1:1
  const lookId = opt.json.looks.find((l) => l.group === 'film')?.id ?? opt.json.looks[0].id
  const e3 = await call('edit_photo', { path: W('scene.heic'), look: { id: lookId, amount: 80 }, adjust: { light: { exposure: 0.3, contrast: 10 }, presence: { vibrance: 15 } }, grain: { amount: 20 }, geometry: { straighten: 3, crop_aspect: '1:1' }, export: { format: 'webp', quality: 80, size: { mode: 'pixels', width: 200, height: 200 } } }, 'edit heic')
  show('edit heic', e3.json ?? e3.text)
  const p3 = e3.error ? {} : probe(await fs.readFile(e3.json.output))
  check(!e3.error && p3.format === 'webp' && p3.width === 200 && p3.height === 200, 'HEIC → WebP 200×200 · 필터 · 기울임 · 1:1', `${p3.width}×${p3.height}`)
  check(e3.json?.applied.light?.exposure === 0.3 && e3.json?.applied.look?.id === lookId && e3.json?.applied.effects?.grain === 20, '손 조정 · 필터 · 그레인이 적용 값에')

  // ── 자동 반듯하게 · 돌리기
  const e4 = await call('edit_photo', { path: W('scene.jpg'), geometry: { rotate90: 1, upright: 'auto' }, export: { size: { mode: 'percent', value: 25 } } }, 'edit upright')
  show('edit upright', e4.json ?? e4.text)
  const p4 = e4.error ? {} : probe(await fs.readFile(e4.json.output))
  check(!e4.error && p4.height > p4.width && !!e4.json.applied.upright, '90도 돌림(세로) + upright 결과 보고', `${p4.width}×${p4.height}`)

  // ── 큰 파일(조각으로 넘김): 24MP PNG
  const big = await call('edit_photo', { path: W('scene.jpg'), output: path.join(OUT, 'named', 'big.png'), grain: { amount: 60, size: 10 }, export: { size: { mode: 'pixels', width: 6000, height: 4000, upscale: true } } }, 'edit big 24MP png')
  const pb = big.error ? {} : probe(await fs.readFile(big.json.output))
  show('edit big 24MP png', big.error ? big.text : { width: big.json.width, height: big.json.height, bytes: big.json.bytes, timing_ms: big.json.timing_ms })
  check(!big.error && pb.width === 6000 && pb.height === 4000 && (await fs.stat(big.json.output)).size === big.json.bytes && big.json.bytes > 10e6, '24MP · 10MB 넘는 파일을 온전히 받음', `${((big.json?.bytes ?? 0) / 1e6).toFixed(1)} MB`)
  const bigJ = await call('edit_photo', { path: W('scene.jpg'), output: path.join(OUT, 'named', 'big.jpg'), grain: { amount: 60, size: 10 }, export: { quality: 100, size: { mode: 'pixels', width: 6000, height: 4000, upscale: true } } }, 'edit big 24MP jpeg')
  const pj = bigJ.error ? {} : probe(await fs.readFile(bigJ.json.output))
  show('edit big 24MP jpeg', bigJ.error ? bigJ.text : { width: bigJ.json.width, height: bigJ.json.height, bytes: bigJ.json.bytes, timing_ms: bigJ.json.timing_ms })
  check(!bigJ.error && pj.format === 'jpeg' && pj.width === 6000 && pj.height === 4000, '24MP JPEG', `${((bigJ.json?.bytes ?? 0) / 1e6).toFixed(1)} MB`)

  // ── 24MP 원본(위에서 만든 합성 JPEG)을 열어 자동 균형 + 긴 변 2000
  const src24 = path.join(OUT, 'named', 'big.jpg')
  const i24 = await call('inspect_photo', { path: src24 }, 'inspect 24MP jpeg')
  check(!i24.error && i24.json.width === 6000, '24MP 원본 열기', `open ${i24.json?.timing_ms.open} ms`)
  const e24 = await call('edit_photo', { path: src24, auto: { concept: 'balanced' }, export: { size: { mode: 'long_edge', value: 2000 } } }, 'edit 24MP → long 2000')
  const p24 = e24.error ? {} : probe(await fs.readFile(e24.json.output))
  show('edit 24MP → long 2000', e24.error ? e24.text : { width: e24.json.width, height: e24.json.height, bytes: e24.json.bytes, timing_ms: e24.json.timing_ms })
  check(!e24.error && p24.width === 2000 && p24.height === 1333, '24MP → 긴 변 2000 JPEG', `${p24.width}×${p24.height}`)
  const f24 = await call('edit_photo', { path: src24, auto: { concept: 'balanced' }, export: { quality: 92 } }, 'edit 24MP → full size')
  show('edit 24MP → full size', f24.error ? f24.text : { width: f24.json.width, height: f24.json.height, bytes: f24.json.bytes, timing_ms: f24.json.timing_ms })
  check(!f24.error && f24.json.width === 6000, '24MP → 원본 크기 JPEG')

  // ── preview_photo
  const pv = await call('preview_photo', { path: W('scene.dng'), auto: { concept: 'balanced' } }, 'preview')
  const image = pv.res.content.find((c) => c.type === 'image')
  const pvBuf = image ? Buffer.from(image.data, 'base64') : Buffer.alloc(0)
  const pp = probe(pvBuf)
  await fs.writeFile(path.join(OUT, 'preview.jpg'), pvBuf)
  show('preview', pv.json ?? pv.text)
  check(!!image && image.mimeType === 'image/jpeg' && pp.format === 'jpeg' && Math.max(pp.width, pp.height) <= 1024 && pp.width > 0, 'preview: image 콘텐츠 · JPEG · 긴 변 1024 이하', `${pp.width}×${pp.height} ${pvBuf.length} B`)

  // ── batch_edit: 폴더 + 무늬
  const b1 = await call('batch_edit', { folder: WORK, pattern: 'scene*', output_dir: path.join(OUT, 'batch'), auto: { concept: 'balanced' }, export: { size: { mode: 'long_edge', value: 800 } } }, 'batch folder')
  show('batch folder', b1.json ?? b1.text)
  check(!b1.error && b1.json.saved === 3 && b1.json.failed_count === 0, 'batch: scene.jpg · dng · heic 3장', `skipped ${b1.json?.skipped?.length ?? 0}`)
  for (const r of b1.json?.results ?? []) {
    const p = probe(await fs.readFile(r.output))
    check(p.format === 'jpeg' && Math.max(p.width, p.height) <= 800 && path.dirname(r.output) === path.join(OUT, 'batch'), `  ${path.basename(r.output)}`, `${p.width}×${p.height}`)
  }
  check((b1.json?.skipped ?? []).every((s) => /_edit/.test(s.path)) && (b1.json?.skipped ?? []).length >= 2, 'batch: 앞서 만든 _edit 결과는 건너뜀')
  // 파일 목록 + 없는 파일 하나
  const b2 = await call('batch_edit', { paths: [W('scene.jpg'), W('missing.jpg'), W('gps-le.jpg')], output_dir: path.join(OUT, 'batch2'), look: { id: lookId } }, 'batch paths')
  show('batch paths', b2.json ?? b2.text)
  check(b2.json?.saved === 2 && b2.json?.failed_count === 1 && /not found/.test(b2.json.failed[0].reason), 'batch: 실패 사유를 파일별로')
  check((await gpsOf(b2.json.results[1].output)) === null, 'batch: 위치 정보 기본으로 뺌')

  // ── 안전
  const bad = [
    ['허용 폴더 밖 읽기', 'edit_photo', { path: path.join(REPO, 'tests/assets/scene.jpg') }, /outside the allowed/],
    ['허용 폴더 밖 쓰기', 'edit_photo', { path: W('scene.jpg'), output: path.join(REPO, 'tests/out/x.jpg') }, /outside the allowed/],
    ['상대 경로', 'inspect_photo', { path: 'scene.jpg' }, /absolute/],
    ['모르는 확장자', 'inspect_photo', { path: path.join(HERE, 'smoke.mjs') }, /unsupported|outside/],
    ['모르는 키', 'edit_photo', { path: W('scene.jpg'), redact: [] }, /unrecognized|Unrecognized|invalid/i],
    ['범위 밖 값', 'edit_photo', { path: W('scene.jpg'), adjust: { light: { exposure: 99 } } }, /too_big|Too big|invalid|<=/i],
    ['모르는 콘셉트', 'edit_photo', { path: W('scene.jpg'), auto: { concept: 'nope' } }, /invalid|Invalid/i],
    ['확장자와 형식 불일치', 'edit_photo', { path: W('scene.jpg'), output: path.join(OUT, 'a.png'), export: { format: 'jpeg' } }, /does not match/],
    ['paths 와 folder 둘 다', 'batch_edit', { paths: [W('scene.jpg')], folder: WORK }, /exactly one/],
  ]
  for (const [what, name, args, re] of bad) {
    let msg = ''
    try {
      const r = await call(name, args, `bad ${what}`)
      msg = r.error ? r.text : 'no error'
    } catch (err) {
      msg = String(err.message)
    }
    check(re.test(msg), `거절: ${what}`, msg.slice(0, 110).replace(/\s+/g, ' '))
  }
  const o1 = await call('edit_photo', { path: W('scene.jpg'), output: e1.json.output }, 'existing output')
  check(!o1.error && o1.json.output !== e1.json.output && !!o1.json.renamed, '준 output 이 이미 있으면 덮어쓰지 않고 번호', path.basename(o1.json?.output ?? ''))

  // ── 원본은 그대로
  let same = true
  for (const [file, h] of Object.entries(hashes)) same &&= (await sha(file)) === h
  check(same, '원본 파일은 바뀌지 않음')
  check(!/blocked request/.test(stderr), '바깥 요청 없음(막힌 요청 기록 0)')
  check(!/page error/.test(stderr), '엔진 쪽 오류 없음')
} finally {
  await client.close()
}

// 서버가 스스로 내려갔는지
await new Promise((r) => setTimeout(r, 1500))
let alive = true
try {
  process.kill(pid, 0)
} catch {
  alive = false
}
if (alive) process.kill(pid)
check(!alive, '연결이 끊기면 서버 · 브라우저가 내려감')

console.log('\n── 걸린 시간(ms) ──')
for (const [k, v] of Object.entries(times)) if (!k.startsWith('bad ')) console.log(`${String(v).padStart(7)}  ${k}`)
console.log('\n── 서버 기록(stderr) ──\n' + stderr.trim())
console.log(failures ? `\n실패 ${failures}개` : '\n모두 통과')
process.exit(failures ? 1 : 0)
