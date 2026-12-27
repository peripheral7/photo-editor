// 디코더 브라우저 시험 — 헤드리스 Chromium 에서 진짜 워커 · wasm 으로 돈다
//   먼저: python3 tests/decode/make-assets.py   (큰 파일 시험은 --big 도)
//   개발 서버: PHOTO_VITE_CACHE=node_modules/.vite-decode npx vite --port 5192
//   돌리기:   node tests/decode/run.cjs [주소]        (기본 http://localhost:5192/tests/decode/harness.html)
//   빌드 결과: npx vite build --config tests/decode/vite.build.config.mjs && npx vite preview --config tests/decode/vite.build.config.mjs
//             DECODE_ASSETS=http://localhost:5192 node tests/decode/run.cjs http://localhost:5193/harness.html
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const URL_ = process.argv[2] || 'http://localhost:5192/tests/decode/harness.html'
// 시험 파일을 받을 곳(빌드 결과에는 시험 파일이 없어 개발 서버에서 받는다)
const ASSET_ORIGIN = process.env.DECODE_ASSETS || ''
const A = `${ASSET_ORIGIN}/tests/decode/assets/`
const BIG = `${ASSET_ORIGIN}/tests/assets/big/`
const SCENE = `${ASSET_ORIGIN}/tests/assets/scene.jpg`
const OUT = path.join(__dirname, '..', 'out')
const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', 'expected.json'), 'utf8'))
const hasBig = fs.existsSync(path.join(__dirname, '..', 'assets', 'big', 'big.dng'))

const results = []
let failed = 0
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail) })
  if (!ok) failed++
  console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${detail ? '  — ' + detail : ''}`)
}
const f3 = (v) => (Array.isArray(v) ? '[' + v.map((x) => x.toFixed(3)).join(' ') + ']' : Number(v).toFixed(3))
const near = (a, b, tol) => Math.abs(a - b) <= tol

// 밝기 계단: x(0..1) ↔ 장면 밝기
const [L0, L1] = expected.rampLevels
const rampX = (level) => Math.log(level / L0) / Math.log(L1 / L0)

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const consoleErrors = []
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message))
  const badResponses = []
  page.on('response', (r) => {
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`)
  })
  const open = async () => {
    await page.goto(URL_)
    await page.waitForFunction('window.decodeTest', null, { timeout: 30000 })
  }
  await open()
  // 개발 서버가 의존성을 처음 묶으면 페이지를 다시 연다 — 그때는 한 번 더
  const call = async (fn, ...args) => {
    for (let i = 0; ; i++) {
      try {
        return await page.evaluate(([fn, args]) => window.decodeTest[fn](...args), [fn, args])
      } catch (err) {
        if (i >= 2 || !/Execution context was destroyed|navigation/i.test(String(err))) throw err
        await page.waitForTimeout(1500)
        await open()
      }
    }
  }
  const run = (url, o) => call('run', url, o)
  const thumb = (url, size, show) => call('thumb', url, size, show)

  const isolated = await page.evaluate(() => self.crossOriginIsolated)
  console.log(`주소 ${URL_}  교차 출처 격리 ${isolated}`)

  // ───────── 1. RAW 본 길 ─────────
  console.log('\n[RAW] scene.dng')
  const scene = await run(A + 'scene.dng', { show: true, keep: 'raw' })
  check('RAW 가 풀린다', scene.ok, scene.error ? JSON.stringify(scene.error) : `${Math.round(scene.ms)}ms`)
  if (scene.ok) {
    check('선형 16비트 RGB', scene.pixelType === 'u16' && scene.linear === true && scene.channels === 3 && scene.length === scene.width * scene.height * 3, `${scene.pixelType} linear=${scene.linear} ch=${scene.channels} len=${scene.length}`)
    check('크기 900×600', scene.width === 900 && scene.height === 600, `${scene.width}×${scene.height}`)
    check('미리보기가 먼저 온다', scene.preview && scene.preview.ms < scene.ms, scene.preview ? `미리보기 ${Math.round(scene.preview.ms)}ms < 전체 ${Math.round(scene.ms)}ms, ${scene.preview.width}×${scene.preview.height}` : '없음')
    check('진행 단계 read → preview → decode → done', ['read', 'preview', 'decode', 'done'].every((s) => scene.progress.some((p) => p.startsWith(s + '@'))), scene.progress.join(' '))
    // 장면 흰색이 초록 포화의 0.6 → 센서 여유 log2(1/min(preMul)) + 그 아래 0.74 EV. 기본 톤이 밝히는 만큼은 덜 올린다
    check('baseExposure 1.4..2.0 EV', scene.baseExposure >= 1.4 && scene.baseExposure <= 2.0, f3(scene.baseExposure))
    check('whiteLevel = 2^baseExposure', near(scene.whiteLevel, Math.pow(2, scene.baseExposure), 0.01), f3(scene.whiteLevel))
    const m = scene.meta
    check('메타: 제조사 · 기종 · 렌즈 · ISO · 셔터 · 조리개 · 초점거리 · 시각', m.make === 'Hyeonsang' && /Test D1/.test(m.model) && /50mm/.test(m.lens) && m.iso === 200 && near(m.shutter, 1 / 250, 1e-5) && near(m.aperture, 5.6, 0.01) && m.focalLength === 50 && m.takenAt === '2026-05-17T14:23:05', JSON.stringify(m))
    check('메타: 형식 · 원본 크기 · 16비트', m.format === 'DNG' && m.width === 900 && m.height === 600 && m.bitDepth === 16, `${m.format} ${m.width}×${m.height} ${m.bitDepth}`)
    check('촬영 색온도 ≈ 6500K', m.asShotKelvin > 6000 && m.asShotKelvin < 7000, m.asShotKelvin)
    check('화면 스레드가 멈추지 않는다(< 50ms)', scene.longestStall < 50, `${Math.round(scene.longestStall)}ms`)
  }
  const jpg = await run(SCENE, { keep: 'jpg' })
  if (scene.ok && jpg.ok) {
    const cmp = await call('compare', 'raw', 'jpg')
    // 기본 밝기 + 기본 톤을 입힌 RAW 가 「카메라 JPEG」과 비슷한 밝기 · 색으로 열리는가(8비트 평균 차)
    check('RAW 기본 모습 ≈ 원본 JPEG', cmp && cmp.meanAbs < 14 && Math.abs(cmp.lumaA - cmp.lumaB) < 8, cmp ? `평균 차 ${cmp.meanAbs.toFixed(1)}/255, 밝기 ${cmp.lumaA.toFixed(1)} vs ${cmp.lumaB.toFixed(1)}` : '')
  }

  // ───────── 2. 하이라이트 여유 ─────────
  console.log('\n[하이라이트 여유] ramp.dng — 초록이 장면 밝기 1.67 에서 넘치고, 빨강 2.27 · 파랑 3.54 에서 넘친다(텅스텐 화이트밸런스)')
  const levels = [0.5, 1.0, 1.5, 1.8, 2.0, 2.2, 2.6, 3.2, 4.5, 5.8]
  const rows = [1 / 6, 0.5, 5 / 6]
  const points = rows.flatMap((y) => levels.map((l) => [rampX(l), y]))
  const ramp = await run(A + 'ramp.dng', { points, show: true })
  check('ramp.dng 가 풀린다', ramp.ok, ramp.error ? JSON.stringify(ramp.error) : '')
  if (ramp.ok) {
    const at = (row, i) => ramp.points[row * levels.length + i]
    const gray = levels.map((_, i) => at(0, i))
    const orange = levels.map((_, i) => at(1, i))
    const sky = levels.map((_, i) => at(2, i))
    // 초록 포화에 해당하는 값(= 여유 없이 풀었을 때의 1.0)
    const sG = Math.min(...expected.neutralTungsten) / Math.max(...expected.neutralTungsten)
    const norm = (v) => v.map((x) => x / sG)
    console.log('   장면 밝기      ' + levels.map((l) => l.toFixed(1).padStart(20)).join(''))
    console.log('   회색(÷초록포화)' + gray.map((v) => f3(norm(v)).padStart(20)).join(''))
    console.log('   주황           ' + orange.map((v) => f3(norm(v)).padStart(20)).join(''))
    console.log('   하늘색         ' + sky.map((v) => f3(norm(v)).padStart(20)).join(''))
    const spread = (v) => (Math.max(...v) - Math.min(...v)) / Math.max(...v)
    check('회색 계단이 끝까지 회색(채널 차 < 1.5%) — 자홍 하이라이트 없음', gray.every((v) => spread(v) < 0.015), gray.map((v) => (spread(v) * 100).toFixed(2) + '%').join(' '))
    // 초록이 넘친 뒤(1.67)에도 값이 밝기에 비례해 오른다
    const lin = (i, j) => gray[j][1] / gray[i][1] / (levels[j] / levels[i])
    check('초록이 넘친 위에서도 선형(1.0 → 2.0 → 3.2, 오차 < 3%)', near(lin(1, 4), 1, 0.03) && near(lin(1, 7), 1, 0.03), `비 ${lin(1, 4).toFixed(3)} ${lin(1, 7).toFixed(3)}`)
    check('여유 없이 풀었으면 1.0 에서 잘렸을 값이 살아 있다(밝기 3.2 → 초록포화의 1.8배 이상)', norm(gray[7])[1] > 1.8, f3(norm(gray[7])))
    check('세 채널이 다 넘친 곳은 65535 흰색', gray[9].every((x) => x > 0.999), f3(gray[9]))
    const topEV = Math.log2(gray[9][1] / sG)
    check('살린 여유 ≥ 1.0 EV', topEV >= 1.0, `${topEV.toFixed(2)} EV (센서 포화 위)`)
    // 색 있는 밝은 곳: 밝기 2.0 에서 채널 비가 어두운 곳(0.5)과 같다 — 여유 없이 풀면 가장 밝은 채널이 1.0 에 잘려 비가 무너진다
    const ratio = (v) => [v[0] / v[1], v[2] / v[1]]
    const iHi = levels.indexOf(1.8)
    const ro = [ratio(orange[0]), ratio(orange[iHi])]
    const rs = [ratio(sky[0]), ratio(sky[iHi])]
    check('주황: 밝기 1.8 에서 빨강이 1.0 을 넘어 살아 있고 색 비 유지(< 3%)', norm(orange[iHi])[0] > 1.05 && near(ro[1][0] / ro[0][0], 1, 0.03), `R ${norm(orange[iHi])[0].toFixed(3)}, R/G ${ro[0][0].toFixed(3)} → ${ro[1][0].toFixed(3)}`)
    check('하늘색: 밝기 1.8 에서 파랑이 1.0 을 넘어 살아 있고 색 비 유지(< 3%)', norm(sky[iHi])[2] > 1.05 && near(rs[1][1] / rs[0][1], 1, 0.03), `B ${norm(sky[iHi])[2].toFixed(3)}, B/G ${rs[0][1].toFixed(3)} → ${rs[1][1].toFixed(3)}`)
    // 주황은 초록이 2.3 근처에서야 넘친다 — 그 전(2.2)까지는 1.0 을 훌쩍 넘은 곳에서도 채널이 서로 다르다
    const iTop = levels.indexOf(2.2)
    check('가장 밝은 곳 가까이(밝기 2.2)에서 채널이 서로 다른 값', spread(orange[iTop]) > 0.5 && norm(orange[iTop])[0] > 1.3, `주황 ${f3(norm(orange[iTop]))}`)
    // 색 → 흰색: 밝기(luma)가 줄지 않는다. 채널 하나(주황의 빨강)는 흰색 높이로 내려올 수 있다
    const lum = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    const mono = (arr) => arr.every((v, i) => i === 0 || lum(v) >= lum(arr[i - 1]) - 0.002)
    check('색 계단이 흰색으로 넘어갈 때 밝기가 줄지 않는다', mono(orange) && mono(sky), `주황 ${orange.map((v) => (lum(v) / sG).toFixed(2)).join(' ')} · 하늘 ${sky.map((v) => (lum(v) / sG).toFixed(2)).join(' ')}`)
    check('미리보기 · DNG 태그가 없으면 센서 여유 + 0.4 EV', near(ramp.baseExposure, Math.log2(1 / sG) + 0.4, 0.02), `${f3(ramp.baseExposure)} (여유 ${Math.log2(1 / sG).toFixed(3)})`)
    check('촬영 색온도 ≈ 3200K', ramp.meta.asShotKelvin > 2900 && ramp.meta.asShotKelvin < 3500, ramp.meta.asShotKelvin)
  }
  // 해 주변: 센서가 넘친 곳과 그 둘레
  if (scene.ok) {
    const sun = await run(A + 'scene.dng', { points: [[0.78, 0.18], [0.745, 0.18], [0.73, 0.18], [0.70, 0.18]], preview: false })
    const pts = sun.points
    check('해 한가운데는 흰색(65535)', pts[0].every((x) => x > 0.999), f3(pts[0]))
    check('해 둘레는 1.0 아래에서 채널이 서로 다르다(색이 남아 있다)', pts.slice(2).every((v) => Math.max(...v) < 0.999 && Math.max(...v) - Math.min(...v) > 0.005), pts.slice(1).map(f3).join(' '))
    check('미리보기를 바라지 않으면 보내지 않는다', !sun.preview, '')
  }

  // ───────── 3. 방향 · 줄이기 ─────────
  console.log('\n[방향 · 크기]')
  const rot = await run(A + 'rot.dng', { show: true, keep: 'rot', points: [[0.5, 0.5]] })
  check('Orientation 6 → 세로 240×360', rot.ok && rot.width === 240 && rot.height === 360 && rot.meta.width === 240 && rot.meta.height === 360, rot.ok ? `${rot.width}×${rot.height}` : JSON.stringify(rot.error))
  check('미리보기도 같은 방향 · 비슷한 밝기', rot.ok && rot.preview && rot.preview.width === 240 && rot.preview.height === 360, rot.preview ? `${rot.preview.width}×${rot.preview.height}` : '없음')
  check('내장 JPEG 이 있으면 그것에 맞춘다(DNG 태그보다 먼저)', rot.ok && rot.baseExposure > 1.4 && rot.baseExposure < 2.0, rot.ok ? f3(rot.baseExposure) : '')
  const small = await run(A + 'scene.dng', { maxEdge: 300, preview: false })
  check('maxEdge 300 → 300×200, 원본 크기는 메타에', small.ok && small.width === 300 && small.height === 200 && small.meta.width === 900 && small.meta.height === 600, small.ok ? `${small.width}×${small.height} meta ${small.meta.width}×${small.meta.height}` : '')
  const half = await run(A + 'scene.dng', { half: true, preview: false })
  check('half → 450×300', half.ok && half.width === 450 && half.height === 300 && half.meta.width === 900, half.ok ? `${half.width}×${half.height}, ${Math.round(half.ms)}ms` : '')
  check('줄여도 평균 밝기가 같다(±1%)', small.ok && half.ok && scene.ok && near(small.mean[1] / scene.mean[1], 1, 0.01) && near(half.mean[1] / scene.mean[1], 1, 0.01), small.ok && half.ok ? `${(small.mean[1] / scene.mean[1]).toFixed(4)} ${(half.mean[1] / scene.mean[1]).toFixed(4)}` : '')

  // 내장 JPEG 이 없는 파일: LibRaw 가 아는 썸네일(무압축 RGB) → 미리보기, 그것도 없으면 반 크기로 풀어 만든다
  const nopv = await run(A + 'nopv.dng', { show: true, keep: 'nopv' })
  check('내장 JPEG 없는 RAW: LibRaw 썸네일이 미리보기로(96×64, 180도)', nopv.ok && nopv.preview && nopv.preview.width === 96 && nopv.preview.height === 64 && nopv.width === 240 && nopv.height === 160, nopv.ok ? `미리보기 ${nopv.preview ? nopv.preview.width + '×' + nopv.preview.height : '없음'} → ${nopv.width}×${nopv.height}, baseExposure ${f3(nopv.baseExposure)}` : JSON.stringify(nopv.error))
  // 180도 돌린 그림: 해(원본 오른쪽 위)가 왼쪽 아래로 — 미리보기와 원본이 같은 방향
  const nopvSun = await run(A + 'nopv.dng', { points: [[0.22, 0.82], [0.78, 0.18]], preview: false })
  check('Orientation 3 → 해가 왼쪽 아래', nopvSun.ok && nopvSun.points[0][1] > 0.9 && nopvSun.points[1][1] < 0.5, nopvSun.ok ? nopvSun.points.map(f3).join(' ') : '')
  const t1 = await thumb(A + 'nopv.dng', 80, true)
  check('작은 그림 nopv.dng(LibRaw 썸네일)', t1.ok && t1.width === 80 && t1.height === 53 && t1.mean[1] > 0.3 && t1.mean[1] < 0.6, t1.ok ? `${t1.width}×${t1.height} ${Math.round(t1.ms)}ms 평균 ${f3(t1.mean)}` : t1.error)
  const t2 = await thumb(A + 'ramp.dng', 200, true)
  check('작은 그림 ramp.dng(썸네일이 아예 없음 → 반 크기로 풀어 기본 톤)', t2.ok && t2.width === 200 && t2.height === 75 && t2.mean[1] > 0.3, t2.ok ? `${t2.width}×${t2.height} ${Math.round(t2.ms)}ms 평균 ${f3(t2.mean)}` : t2.error)

  // ───────── 4. NEF 구조 · 그 밖 그릇 ─────────
  console.log('\n[NEF 구조(가짜 파일)] — 원본 자료가 깨져 있어 내장 JPEG 로 열려야 한다')
  const nef = await run(A + 'fake.nef', { show: true })
  check('previewOnly 로 열린다', nef.ok && nef.previewOnly === true && nef.pixelType === 'bitmap' && nef.kind === 'raw', nef.ok ? `${nef.pixelType} previewOnly=${nef.previewOnly} ${Math.round(nef.ms)}ms` : JSON.stringify(nef.error))
  check('가장 큰 내장 JPEG(900×600) + 그릇의 방향(8) → 600×900', nef.ok && nef.width === 600 && nef.height === 900, nef.ok ? `${nef.width}×${nef.height}` : '')
  check('메타는 TIFF 에서(NIKON · ISO 800 · 1/60 · f2.8 · 35mm)', nef.ok && /NIKON/.test(nef.meta.make) && nef.meta.model === 'NIKON D750' && nef.meta.iso === 800 && near(nef.meta.shutter, 1 / 60, 1e-4) && near(nef.meta.aperture, 2.8, 0.01) && nef.meta.focalLength === 35 && nef.meta.format === 'NEF', nef.ok ? JSON.stringify(nef.meta) : '')
  check('미리보기가 먼저 온다', nef.ok && nef.preview && nef.preview.ms < 400, nef.preview ? `${Math.round(nef.preview.ms)}ms` : '없음')
  for (const [name, w, h] of [['fake.nef', 200, 133], ['fake.raf', 200, 133], ['fake.cr3', 200, 133], ['fake.rw2', 200, 133], ['fake.orf', 200, 133], ['scene.dng', 200, 133], ['rot.dng', 133, 200]]) {
    const t = await thumb(A + name, 200, true)
    const okSize = t.ok && Math.max(t.width, t.height) <= 200 && Math.abs(t.width - (name === 'fake.nef' ? h : w)) <= 2
    check(`작은 그림 ${name}`, okSize && t.mean[1] > 0.3 && t.mean[1] < 0.6, t.ok ? `${t.width}×${t.height} ${Math.round(t.ms)}ms 평균 ${f3(t.mean)}` : t.error)
  }

  // ───────── 5. HEIC ─────────
  console.log('\n[HEIC] — 헤드리스 Chromium 은 HEIC 를 못 풀어 libheif(wasm) 길로 간다')
  await run(A + 'scene.heic', { keep: 'warm' })
  const ref450 = await run(SCENE, { maxEdge: 450, keep: 'ref450' })
  for (const [name, wantType, wantDepth] of [['scene.heic', 'u8', 8], ['rot.heic', 'u8', 8], ['ten.heic', 'u16', 16], ['p3.heic', 'u16', 8], ['p3icc.heic', 'u16', 8]]) {
    const r = await run(A + name, { keep: name, show: true })
    const cmp = r.ok && ref450.ok ? await call('compare', name, 'ref450') : null
    check(`${name}: ${wantType} 450×300, 원본과 같다`, r.ok && r.kind === 'heif' && r.width === 450 && r.height === 300 && r.pixelType === wantType && r.linear === false && r.meta.bitDepth === wantDepth && cmp && cmp.meanAbs < 4, r.ok ? `${r.pixelType} ${r.width}×${r.height} depth ${r.meta.bitDepth} 평균 차 ${cmp ? cmp.meanAbs.toFixed(2) : '?'}/255 ${Math.round(r.ms)}ms` : JSON.stringify(r.error))
    if (name === 'rot.heic' && r.ok) check('rot.heic: EXIF 메타(제조사 · 기종) + EXIF 바이트 보관', r.meta.make === 'Hyeonsang' && r.meta.model === 'Test Phone' && r.exifBytes > 40, `${JSON.stringify(r.meta)} exif ${r.exifBytes}B`)
  }
  // HDR(HLG 10비트) → 선형 + 여유
  const hw = expected.hlgSize
  const hlg = await run(A + 'hlg.heic', { show: true, points: expected.hlgPoints.map(([x, y]) => [x / (hw[0] - 1), y / (hw[1] - 1)]) })
  check('hlg.heic: 선형 16비트, baseExposure 3 · whiteLevel 8', hlg.ok && hlg.pixelType === 'u16' && hlg.linear === true && hlg.baseExposure === 3 && hlg.whiteLevel === 8 && hlg.meta.bitDepth === 16, hlg.ok ? `${hlg.pixelType} linear=${hlg.linear} ${hlg.baseExposure}/${hlg.whiteLevel}` : JSON.stringify(hlg.error))
  if (hlg.ok) {
    // 2^baseExposure 를 곱하면 장면 밝기(흰색 = 1)로 돌아온다. 해 한가운데는 1 을 훌쩍 넘는다
    const got = hlg.points.map((v) => v.map((x) => x * 8))
    const worst = Math.max(...got.map((v, i) => Math.max(...v.map((x, c) => Math.abs(x - expected.hlgPoints[i][2][c]) / Math.max(expected.hlgPoints[i][2][c], 0.05)))))
    // 손실 압축 + 한 화소 대 5×5 평균이라 넉넉히 잡는다(전달 함수가 틀리면 몇 배씩 어긋난다)
    check('hlg.heic: 장면 밝기로 돌아온다(오차 < 20%), 해는 흰색의 3배 이상', worst < 0.2 && Math.max(...got[4]) > 3, `가장 큰 오차 ${(worst * 100).toFixed(1)}%, 해 ${f3(got[4])} (참값 ${f3(expected.hlgPoints[4][2])}), 점별 ${got.map((v, i) => f3(v) + '↔' + f3(expected.hlgPoints[i][2])).join(' ')}`)
  }
  const ht = await thumb(A + 'rot.heic', 160, true)
  check('작은 그림 rot.heic', ht.ok && ht.width === 160 && ht.height === 107, ht.ok ? `${ht.width}×${ht.height} ${Math.round(ht.ms)}ms` : ht.error)

  // ───────── 6. 브라우저가 푸는 형식 · 16비트 ─────────
  console.log('\n[JPEG · PNG · TIFF]')
  check('JPEG → 비트맵 1800×1200', jpg.ok && jpg.pixelType === 'bitmap' && jpg.width === 1800 && jpg.height === 1200 && jpg.kind === 'bitmap' && jpg.baseExposure === 0 && jpg.whiteLevel === 1, jpg.ok ? `${jpg.pixelType} ${jpg.width}×${jpg.height} ${Math.round(jpg.ms)}ms` : JSON.stringify(jpg.error))
  const ex = await run(A + 'exif.jpg', { keep: 'exif', show: true })
  const exCmp = ex.ok ? await call('compare', 'exif', 'ref450') : null
  check('JPEG EXIF 방향 6 적용 → 450×300', ex.ok && ex.width === 450 && ex.height === 300 && exCmp && exCmp.meanAbs < 4, ex.ok ? `${ex.width}×${ex.height} 평균 차 ${exCmp ? exCmp.meanAbs.toFixed(2) : '?'}` : JSON.stringify(ex.error))
  check('JPEG 메타 + APP1 바이트 보관', ex.ok && ex.meta.make === 'Hyeonsang' && ex.meta.model === 'Test Cam J' && ex.meta.iso === 400 && near(ex.meta.shutter, 1 / 125, 1e-5) && near(ex.meta.aperture, 4, 0.01) && ex.meta.focalLength === 24 && ex.meta.lens === 'Test 24mm F4' && ex.meta.takenAt === '2026-05-17T14:23:05' && ex.exifBytes > 100, ex.ok ? `${JSON.stringify(ex.meta)} exif ${ex.exifBytes}B` : '')
  const jm = await run(SCENE, { maxEdge: 512 })
  check('JPEG maxEdge 512 → 512×341', jm.ok && jm.width === 512 && jm.height === 341 && jm.meta.width === 1800, jm.ok ? `${jm.width}×${jm.height}` : '')
  const [dw, dh] = expected.deepSize
  const dpts = expected.deepPoints.map(([x, y]) => [x / (dw - 1), y / (dh - 1)])
  for (const name of ['deep.png', 'deep.tif', 'deep-zip.tif']) {
    const r = await run(A + name, { points: dpts })
    const exact = r.ok && r.points.every((v, i) => v.every((x, c) => Math.round(x * 65535) === expected.deepPoints[i][2][c]))
    check(`${name}: 16비트 그대로(값 일치)`, r.ok && r.pixelType === 'u16' && r.linear === false && r.width === dw && r.height === dh && r.meta.bitDepth === 16 && exact, r.ok ? `${r.pixelType} ${r.width}×${r.height} ${Math.round(r.ms)}ms 값 ${exact ? '일치' : JSON.stringify(r.points[1].map((x) => Math.round(x * 65535))) + ' ≠ ' + JSON.stringify(expected.deepPoints[1][2])}` : JSON.stringify(r.error))
  }
  const rawTif = await run(A + 'deep-raw.tif', { points: dpts.slice(0, 2) })
  check('deep-raw.tif: 무압축 16비트', rawTif.ok && rawTif.pixelType === 'u16' && rawTif.width === dw && rawTif.height === 64 && Math.round(rawTif.points[0][0] * 65535) === expected.deepPoints[0][2][0], rawTif.ok ? `${rawTif.width}×${rawTif.height}` : JSON.stringify(rawTif.error))

  // ───────── 7. 실패 · 취소 ─────────
  console.log('\n[실패 · 취소]')
  const mode = await page.evaluate(() => window.decodeTest.mode)
  const failures = await page.evaluate(async () => {
    const T = window.decodeTest
    const txt = URL.createObjectURL(new File(['hello world, not an image'], 'note.xyz'))
    const cut = URL.createObjectURL(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 2, 3])], 'cut.jpg'))
    const a = await T.run(txt + '#note.xyz')
    const b = await T.run(cut + '#cut.jpg')
    return { a, b, sup: [T.isSupported('a.NEF'), T.isSupported('a.cr3'), T.isSupported('a.heic'), T.isSupported('a.jpg'), T.isSupported('x', 'image/png'), T.isSupported('a.txt'), T.isSupported('a.svg', 'image/svg+xml')] }
  })
  check('모르는 형식 → unsupported', !failures.a.ok && failures.a.error.code === 'unsupported', JSON.stringify(failures.a.error))
  check('깨진 JPEG → corrupt', !failures.b.ok && failures.b.error.code === 'corrupt', JSON.stringify(failures.b.error))
  check('isSupported: NEF CR3 HEIC JPG image/png 은 참, txt · svg 는 거짓', JSON.stringify(failures.sup) === JSON.stringify([true, true, true, true, true, false, false]), JSON.stringify(failures.sup))
  const acc = await page.evaluate(() => ({ accept: window.decodeTest.accept, n: window.decodeTest.extensions.length }))
  check('accept 에 RAW 확장자', /\.nef/.test(acc.accept) && /\.cr3/.test(acc.accept) && /\.arw/.test(acc.accept) && /\.heic/.test(acc.accept) && /image\/\*/.test(acc.accept), `${acc.n}개 확장자`)

  // ───────── 8. 큰 파일 ─────────
  if (hasBig) {
    console.log('\n[큰 파일] big.dng 8256×5504(4,500만 화소, 92MB)')
    const memBefore = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0))
    const big = await run(BIG + 'big.dng', {})
    check('4,500만 화소 RAW 가 풀린다', big.ok && big.width === 8256 && big.height === 5504 && big.length === 8256 * 5504 * 3, big.ok ? `${(big.ms / 1000).toFixed(1)}s, 미리보기 ${big.preview ? Math.round(big.preview.ms) + 'ms ' + big.preview.width + '×' + big.preview.height : '없음'}, 단계 ${big.progress.join(' ')}` : JSON.stringify(big.error))
    check('푸는 동안 화면 스레드가 멈추지 않는다(가장 긴 멈춤 < 100ms)', big.ok && big.longestStall < 100, big.ok ? `${Math.round(big.longestStall)}ms` : '')
    check('큰 파일도 기본 밝기가 같다(작은 것과 ±0.1 EV)', big.ok && scene.ok && near(big.baseExposure, scene.baseExposure, 0.1), big.ok ? `${f3(big.baseExposure)} vs ${f3(scene.baseExposure)}` : '')
    const w0 = await page.evaluate(() => window.decodeTest.workers())
    const again = await run(A + 'scene.dng', { preview: false })
    const w1 = await page.evaluate(() => window.decodeTest.workers())
    check('큰 RAW 뒤에는 워커를 새로 띄운다(wasm 메모리 돌려받기)', again.ok && w1 === w0 + 1, `워커 ${w0} → ${w1}, ${Math.round(again.ms)}ms`)
    const bigHalf = await run(BIG + 'big.dng', { maxEdge: 2560, preview: false })
    check('maxEdge 2560 → 반 크기로 풀어 빠르다', bigHalf.ok && bigHalf.width === 2560 && bigHalf.ms < big.ms * 0.6, bigHalf.ok ? `${bigHalf.width}×${bigHalf.height} ${(bigHalf.ms / 1000).toFixed(1)}s` : JSON.stringify(bigHalf.error))
    const bt = await thumb(BIG + 'big.dng', 256)
    check('큰 RAW 의 작은 그림은 내장 JPEG 로 빠르게', bt.ok && bt.width === 256 && bt.ms < 2500, bt.ok ? `${bt.width}×${bt.height} ${Math.round(bt.ms)}ms` : bt.error)
    const ab = await run(BIG + 'big.dng', { abortAfter: 600, preview: false })
    check('취소하면 바로 AbortError', !ab.ok && ab.error.name === 'AbortError' && ab.error.code === 'aborted', JSON.stringify(ab.error) + ` ${Math.round(ab.ms)}ms`)
    const after = await run(A + 'scene.dng', { preview: false })
    check('취소 뒤 다음 파일이 풀린다(워커 새로 띄움)', after.ok && after.width === 900, after.ok ? `${Math.round(after.ms)}ms` : JSON.stringify(after.error))
    const bj = await run(BIG + 'big.jpg', {})
    check('4,500만 화소 JPEG', bj.ok && bj.width === 8256 && bj.pixelType === 'bitmap', bj.ok ? `${Math.round(bj.ms)}ms 멈춤 ${Math.round(bj.longestStall)}ms` : JSON.stringify(bj.error))
    const memAfter = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0))
    console.log(`   JS 힙(화면 스레드) ${(memBefore / 1e6).toFixed(0)}MB → ${(memAfter / 1e6).toFixed(0)}MB`)
  } else {
    console.log('\n[큰 파일] 건너뜀 — python3 tests/decode/make-assets.py --big 으로 만든다')
    const ab = await run(A + 'scene.dng', { abortAfter: 0, preview: false })
    check('취소하면 AbortError', !ab.ok && ab.error.name === 'AbortError', JSON.stringify(ab.error))
  }

  check('콘솔 오류 없음', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
  const realBad = badResponses.filter((r) => !/favicon/.test(r))
  check('4xx · 5xx 응답 없음', realBad.length === 0, realBad.slice(0, 3).join(' | '))

  const tag = mode
  await page.screenshot({ path: path.join(OUT, `decode-${tag}.png`), fullPage: true })
  fs.writeFileSync(path.join(OUT, `decode-${tag}.json`), JSON.stringify({ url: URL_, isolated, results }, null, 1))
  console.log(`\n${results.length - failed}/${results.length} 통과 — 사진 tests/out/decode-${tag}.png`)
  await browser.close()
  process.exit(failed ? 1 : 0)
})().catch((err) => {
  console.error(err)
  process.exit(2)
})
