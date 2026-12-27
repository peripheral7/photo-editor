// 엔진 브라우저 시험 — 헤드리스 Chromium 에서 진짜로 그려 수치로 확인한다.
//   npx vitest run tests/engine                 기본(①~⑤ + 그 밖)
//   ENGINE_PERF=1 npx vitest run tests/engine   ⑥ 속도(6000×4000)도 잰다 → tests/out/engine/perf.json
//   ENGINE_SHOTS=1 npx vitest run tests/engine  tests/out/engine/ 에 그림 모음을 남긴다
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadPlaywright, openSession, saveJson, savePng, type Session } from './harness.mjs'

declare const process: { env: Record<string, string | undefined> }

type Diff = { max: number; mean: number; over1: number; same: boolean; n: number }
type Num = Record<string, number>

const hasBrowser = !!loadPlaywright()

describe.skipIf(!hasBrowser)('engine (헤드리스 Chromium)', () => {
  let s: Session
  beforeAll(async () => {
    s = await openSession()
  }, 120_000)
  afterAll(async () => {
    await s?.close()
  })

  it('① 항등: 기본값 + sRGB 원본 = 원본(±1)', async () => {
    const r = await s.run<Record<string, Diff> & { standardDiffers: number }>('identity')
    for (const k of ['bitmap_full', 'bitmap_single', 'u8_full', 'u8_single', 'u16_full', 'u16_single']) {
      expect(r[k].max, k).toBeLessThanOrEqual(1)
      expect(r[k].mean, k).toBeLessThan(0.01)
    }
    expect(r.standardDiffers).toBeGreaterThan(3)
  }, 120_000)

  it('② 슬라이더마다 이름대로 움직인다', async () => {
    const r = await s.run<Num>('directions')
    const up = ['exposureUp', 'contrastUp', 'contrastLightGray', 'highlightsUpSky', 'shadowsUpDark', 'whitesUp', 'blacksUp', 'tempWarm', 'tintMagenta', 'hslGreenHueTowardYellow', 'gradeShadowBlue', 'fadeMin', 'vignetteBright', 'glow', 'halationRed', 'curveUp', 'grainMid', 'shadowsLift']
    const down = ['exposureDown', 'contrastDown', 'contrastDarkGray', 'highlightsDownSky', 'shadowsDownDark', 'whitesDown', 'blacksDown', 'tempCool', 'hslBlueLumSky', 'monoBlueMixSky', 'curveBlueDown']
    for (const k of up) expect(r[k], k).toBeGreaterThan(0)
    for (const k of down) expect(r[k], k).toBeLessThan(0)
    // 끝값의 세기(세지만 쓸 수 있는 범위)
    expect(r.exposureUp).toBeGreaterThan(0.1)
    expect(r.highlightsDownSky).toBeLessThan(-0.03)
    expect(r.shadowsUpDark).toBeGreaterThan(0.06)
    expect(r.shadowsUpDark).toBeLessThan(0.3)
    // 건드리면 안 되는 곳
    expect(r.highlightsDownDark).toBeLessThan(0.004)
    expect(r.shadowsUpSun).toBeLessThan(0.004)
    expect(r.blacksUpSun).toBeLessThan(0.01)
    expect(r.vignetteCenter).toBeLessThan(0.004)
    expect(r.curveBlueLeavesRed).toBeLessThan(0.004)
    expect(r.gradeShadowLeavesSun).toBeLessThan(0.01)
    expect(r.tempLumaShift).toBeLessThan(0.02)
    expect(r.hslBlueSatGrass).toBeGreaterThan(0.97)
    expect(r.hslBlueSatSky).toBeLessThan(0.5)
    expect(r.vignetteCorner).toBeLessThan(0.6)
    // 생동감: 이미 진한 색 · 피부색은 덜
    expect(r.vibranceUpGrass).toBeGreaterThan(1.3)
    expect(r.vibranceUpSkin).toBeLessThan(r.vibranceUpGrass - 0.2)
    expect(r.vibranceUpRed).toBeLessThan(r.vibranceUpGrass - 0.2)
    expect(r.vibranceDown).toBeLessThan(0.6)
    expect(r.vibranceDown).toBeGreaterThan(0.05)
    expect(r.saturationUp).toBeGreaterThan(1.4)
    expect(r.saturationZero).toBeLessThan(0.004)
    expect(r.monoSat).toBeLessThan(0.004)
    // 결
    expect(r.textureUp).toBeGreaterThan(1.2)
    expect(r.textureDown).toBeLessThan(0.85)
    expect(r.sharpenUp).toBeGreaterThan(1.3)
    expect(r.clarityUp).toBeGreaterThan(1.2)
    expect(r.clarityDown).toBeLessThan(0.85)
    // 밝기 노이즈: 평평한 곳의 알갱이는 80 에서 1/4 아래로, 35(고감도 RAW 처음 값 근처)에서도 절반 아래로 — 줄무늬 경계는 그대로
    expect(r.noiseDown).toBeLessThan(0.25)
    expect(r.noiseMid).toBeLessThan(0.5)
    expect(r.noiseKeepsEdges).toBeGreaterThan(0.9)
    expect(r.colorNoiseDown).toBeLessThan(0.7)
    expect(r.colorNoiseBleed).toBeLessThan(0.02)
    // 그레인: 중간톤에서 강하게 · 평균 밝기는 그대로 · 덩어리(이웃끼리 닮음) · 축소 화면에서는 약하게
    expect(r.grainMid).toBeGreaterThan(r.grainDark * 2)
    expect(r.grainMeanShift).toBeLessThan(0.004)
    expect(r.grainNeighborCorr).toBeGreaterThan(0.2)
    expect(r.grainSmallView).toBeLessThan(r.grainMid * 0.6)
    expect(r.grainStd100).toBeGreaterThan(0.02)
    expect(r.grainStd100).toBeLessThan(0.12)
    // 디헤이즈: 안개 낀 산이 또렷해진다
    expect(r.dehazeStd).toBeGreaterThan(1.2)
    expect(r.dehazeSat).toBeGreaterThan(1.2)
    expect(r.hazeAddStd).toBeLessThan(0.9)
    // 하이라이트 −100: 하늘 결은 살아나고 능선 위에 띠가 없다
    expect(r.skyTextureGain).toBeGreaterThan(1.15)
    expect(Math.abs(r.haloHighlights - r.haloBase)).toBeLessThan(0.012)
    expect(Math.abs(r.haloShadows - r.haloBase)).toBeLessThan(0.012)
    // 섀도 +100: 열리되 회색으로 뜨지 않는다 · 검정은 검정 · 순서가 뒤집히지 않는다
    expect(r.shadowsRelContrast).toBeGreaterThan(0.7)
    expect(r.blackStays).toBeLessThan(0.004)
    expect(r.rampInversions).toBe(0)
  }, 180_000)

  it('③ 타일 내보내기 = 한 장 그리기', async () => {
    const r = await s.run<{ rich: Diff; plain: Diff; small: Diff; tiles: number }>('tiles')
    expect(r.tiles).toBeGreaterThan(20)
    expect(r.rich.max).toBeLessThanOrEqual(1)
    expect(r.rich.mean).toBeLessThan(0.01)
    expect(r.plain.max).toBeLessThanOrEqual(1)
    expect(r.small.max).toBeLessThanOrEqual(1)
  }, 180_000)

  it('④ 기하: 돌리기 · 뒤집기 · 자르기 · 기울임', async () => {
    const r = await s.run<Record<string, Diff & { size: number[] }> & { straighten: { mean: number; max: number; alphaMin: number }; bounds: { corner: number; center: number } }>('geometry')
    for (const k of ['rot1', 'rot2', 'rot3', 'flipH', 'flipV', 'rot1flipH', 'crop', 'rot3crop']) expect(r[k].max, k).toBeLessThanOrEqual(1)
    expect(r.rot1.size).toEqual([1200, 1800])
    expect(r.crop.size).toEqual([900, 600])
    expect(r.rot3crop.size).toEqual([600, 450])
    expect(r.straighten.mean).toBeLessThan(0.6)
    expect(r.straighten.max).toBeLessThanOrEqual(4)
    expect(r.straighten.alphaMin).toBe(255)
    expect(r.bounds.corner).toBe(0)
    expect(r.bounds.center).toBe(255)
  }, 120_000)

  it('④-2 원근: 격자가 식대로 · 밉 · 부분 보정 · 타일 이음매', async () => {
    type Cmp = { mean: number; max: number; alphaBad: number; inside: number; outside: number; size: number[]; want: number[] }
    type Dots = { worst: number; mean: number; found: number }
    type Opaque = { max: number; mean: number; alphaDiff: number; opaque: number }
    const r = await s.run<
      Record<string, Cmp> & {
        dotsFull: Dots
        dotsThumb: Dots
        dotsPlain: Dots
        mask: { err: number; weight: number }
        lod: Record<'top' | 'center' | 'bottom', { foot: number; got: number; ref: number }>
        tiny: Diff
        tinyBounds: Opaque
        differs: number
        tiles: Diff & { count: number }
        tilesBounds: Opaque
        tilesSmall: Diff
        histogram: { total: number; sample: boolean[] }
      }
    >('perspective')
    // 느린 무늬: 결과 화소마다 core 식(z 나눗셈)으로 구한 자리의 값
    for (const k of ['vertical', 'negative', 'horizontal', 'both', 'turned', 'bounds']) {
      expect(r[k].size, k).toEqual(r[k].want)
      expect(r[k].mean, k).toBeLessThan(0.6)
      expect(r[k].max, k).toBeLessThanOrEqual(3)
      expect(r[k].alphaBad, k).toBe(0)
      expect(r[k].inside, k).toBeGreaterThan(0.5)
    }
    // 자르기 화면: 그림 밖은 투명
    expect(r.bounds.outside).toBeGreaterThan(0.1)
    // 격자 점의 무게중심이 식의 자리에서 0.25 화소 안(온 크기 · 썸네일)
    for (const k of ['dotsFull', 'dotsThumb', 'dotsPlain'] as const) {
      expect(r[k].found, k).toBe(20)
      expect(r[k].worst, k).toBeLessThan(0.25)
    }
    // 부분 보정 범위는 그림에 붙어 따라간다
    expect(r.mask.weight).toBeGreaterThan(1000)
    expect(r.mask.err).toBeLessThan(1.5)
    // 밉: 줄어든 쪽(위)도 늘어난 쪽(아래)도 같은 축소율의 평평한 그림과 같은 만큼만 남는다(지글거림 · 뭉개짐 없음)
    expect(r.lod.top.foot).toBeGreaterThan(r.lod.bottom.foot * 1.3)
    for (const k of ['top', 'center', 'bottom'] as const) {
      expect(r.lod[k].got / r.lod[k].ref, k).toBeGreaterThan(0.88)
      expect(r.lod[k].got / r.lod[k].ref, k).toBeLessThan(1.12)
    }
    expect(r.lod.bottom.ref).toBeGreaterThan(r.lod.top.ref * 1.4)
    // 아주 작은 원근 = 원근 없음
    expect(r.tiny.max).toBeLessThanOrEqual(1)
    expect(r.tinyBounds.max).toBeLessThanOrEqual(1)
    expect(r.tinyBounds.alphaDiff).toBeLessThanOrEqual(1)
    expect(r.differs).toBeGreaterThan(0.5)
    // 타일 내보내기 = 한 장 그리기
    expect(r.tiles.count).toBeGreaterThan(20)
    expect(r.tiles.max).toBeLessThanOrEqual(1)
    expect(r.tilesBounds.max).toBeLessThanOrEqual(1)
    expect(r.tilesBounds.alphaDiff).toBeLessThanOrEqual(1)
    expect(r.tilesBounds.opaque).toBeGreaterThan(0.5)
    expect(r.tilesSmall.max).toBeLessThanOrEqual(1)
    expect(r.histogram.total).toBeGreaterThan(1000)
    expect(r.histogram.sample).toEqual([true, true, true])
  }, 240_000)

  it('⑤ 선형 16비트 원본 + 기본 톤', async () => {
    const r = await s.run<{
      expect: number[]
      standard: number[]
      none: number[]
      exposureDown: number[]
      cloudDefault: Num
      cloudExposureDown: Num
      cloudHighlightsDown: Num
      groundDefault: number
      groundShadowsUp: number
      analysisMax: number
      pick: number[]
    }>('linear16')
    // 회색 계단이 baseCurve 그대로
    r.standard.forEach((v, i) => expect(Math.abs(v - r.expect[i]), `step ${i}`).toBeLessThanOrEqual(1))
    for (let i = 1; i < 16; i++) expect(r.standard[i]).toBeGreaterThanOrEqual(r.standard[i - 1])
    // 1.0 을 넘는 구름: 기본 톤이 넘치지 않게 담고, 노출 −2 · 하이라이트 −100 이면 결이 돌아온다
    expect(r.cloudDefault.clipHigh).toBeLessThan(0.01)
    expect(r.cloudDefault.std).toBeGreaterThan(0.005)
    expect(r.cloudExposureDown.fine).toBeGreaterThan(r.cloudDefault.fine * 1.6)
    expect(r.cloudExposureDown.std).toBeGreaterThan(r.cloudDefault.std * 1.6)
    expect(r.cloudHighlightsDown.fine).toBeGreaterThan(r.cloudDefault.fine * 1.3)
    expect(r.cloudHighlightsDown.mean).toBeLessThan(r.cloudDefault.mean - 0.05)
    expect(r.groundShadowsUp).toBeGreaterThan(r.groundDefault + 0.06)
    // 분석 그림 · 스포이드는 1.0 을 넘는 값을 그대로 준다
    expect(r.analysisMax).toBeGreaterThan(3.5)
    expect(r.pick[1]).toBeGreaterThan(3.5)
    for (let i = 1; i < 16; i++) expect(r.none[i]).toBeGreaterThanOrEqual(r.none[i - 1])
    expect(r.exposureDown[15]).toBeLessThan(240)
  }, 120_000)

  it('히스토그램 · 분석 · 스포이드 · LUT · 보기 깃발 · 유실 복구', async () => {
    const r = await s.run<Record<string, unknown>>('misc')
    const h = r.histogram as Num
    expect(h.total).toBeGreaterThan(30000)
    expect(h.sumL).toBe(h.total)
    expect(Math.abs(h.mean - h.expectMean)).toBeLessThan(0.01)
    const a = r.analysis as Num
    expect(a.width).toBe(256)
    expect(Math.abs(a.mean - a.expect) / a.expect).toBeLessThan(0.03)
    const pick = r.pick as { got: number[]; expect: number[] }
    pick.got.forEach((v, i) => expect(Math.abs(v - pick.expect[i])).toBeLessThan(0.01))
    ;(r.pickRotated as number[]).forEach((v, i) => expect(Math.abs(v - pick.got[i])).toBeLessThan(0.002))
    expect((r.lutIdentity as Diff).max).toBeLessThanOrEqual(1)
    expect(r.lutInvertMax).toBeLessThanOrEqual(2)
    expect(r.lutOff).toBe(0)
    expect((r.screenVsThumb as Diff).max).toBeLessThanOrEqual(1)
    expect(r.thumbKeepsScreen).toBe(0)
    expect((r.before as Diff).max).toBeLessThanOrEqual(1)
    expect(r.splitLeft).toBeLessThanOrEqual(1)
    expect(r.splitRight).toBeLessThanOrEqual(1)
    const sun = r.clipSun as number[]
    expect(sun[0]).toBeGreaterThan(240)
    expect(sun[1]).toBeLessThan(60)
    const black = r.clipBlack as number[]
    expect(black[2]).toBeGreaterThan(240)
    expect(black[0]).toBeLessThan(60)
    const mid = r.clipMid as number[]
    expect(mid[0]).toBeGreaterThan(60)
    expect(r.overlayInside).toBeGreaterThan(30)
    expect(r.overlayOutside).toBeLessThanOrEqual(1)
    expect((r.view100 as Diff).max).toBeLessThanOrEqual(1)
    expect(r.outsideAlpha).toBe(0)
    expect(r.insideAlpha).toBe(255)
    const loss = r.contextLoss as { restored: Diff; hasImage: boolean } | null
    if (loss) {
      expect(loss.hasImage).toBe(true)
      expect(loss.restored.max).toBeLessThanOrEqual(1)
    }
  }, 120_000)

  it('⑦ 큰 16비트 원본: 줄인 판 먼저, 온 크기는 뒤에서(멈추지 않고, 끝나면 같은 그림)', async () => {
    type Run = {
      setImageMs: number
      timings: { full: number; slice: number; total: number }
      readyAtOnce: boolean
      readyAfterExport: boolean
      earlyFit: Diff
      earlyFitHs: Diff
      earlyAnalysis: number
      analysisSize: number[]
      lateFit: Diff
      lateFitHs: Diff
      lateFull: Diff
      exportVsSync: Diff
      exportSize: number[]
    }
    const r = await s.run<{ syncMs: number; plain: Run; prepared: Run; replacedReady: boolean; replacedSize: { width: number; height: number }; replacedThumb: number }>('deferred')
    console.log('[engine deferred]', JSON.stringify({ syncMs: Math.round(r.syncMs), plain: { setImage: Math.round(r.plain.setImageMs), full: Math.round(r.plain.timings.full), slice: Math.round(r.plain.timings.slice) }, prepared: { setImage: Math.round(r.prepared.setImageMs), full: Math.round(r.prepared.timings.full), slice: Math.round(r.prepared.timings.slice) } }))
    for (const k of ['plain', 'prepared'] as const) {
      const v = r[k]
      // 온 크기는 뒤에서 올라온다
      expect(v.readyAtOnce, k).toBe(false)
      expect(v.timings.full, k).toBeGreaterThan(0)
      // 올라오는 동안에도 맞춤 화면은 거의 같고(줄인 판), 분석 그림은 같은 크기 · 같은 밝기
      expect(v.earlyFit.mean, k).toBeLessThan(1.5)
      expect(v.earlyAnalysis, k).toBeLessThan(0.01)
      expect(v.analysisSize.slice(0, 2), k).toEqual(v.analysisSize.slice(2))
      // 내보내기는 온 크기를 기다린다 → 한 번에 올린 것과 같다
      expect(v.readyAfterExport, k).toBe(true)
      expect(v.exportSize, k).toEqual([1500, 1000])
      expect(v.exportVsSync.max, k).toBeLessThanOrEqual(2)
      expect(v.exportVsSync.mean, k).toBeLessThan(0.2)
      // 다 올라오면 100% 그림이 한 번에 올린 것과 같다(길잡이는 만든 길이 달라 아주 조금 다르다)
      expect(v.lateFull.max, k).toBeLessThanOrEqual(2)
      expect(v.lateFull.mean, k).toBeLessThan(0.2)
      expect(v.lateFit.max, k).toBeLessThanOrEqual(2)
      expect(v.lateFitHs.mean, k).toBeLessThan(0.3)
    }
    // 길잡이가 붙어 왔으면 올라오는 동안에도 하이라이트 · 섀도가 같은 꼴
    expect(r.prepared.earlyFitHs.mean).toBeLessThan(1.5)
    expect(r.replacedReady).toBe(true)
    expect(r.replacedSize).toEqual({ width: 1200, height: 800 })
    expect(r.replacedThumb).toBeGreaterThan(0.1)
  }, 180_000)

  it('⑧ 끄는 동안 가볍게: 느린 프레임만 줄여 그리고, 멈추거나 놓으면 제 해상도', async () => {
    type St = { on: boolean; scale: number; frameMs: number }
    const r = await s.run<{ fast: St; measured: St; during: St; settled: St; draggingAgain: St; released: St; lowVsFull: Diff; againVsFull: Diff; fullMs: number[]; lowMs: number[] }>('interactive')
    console.log('[engine interactive]', JSON.stringify({ fullMs: r.fullMs.map(Math.round), lowMs: r.lowMs.map(Math.round), frameMs: Math.round(r.measured.frameMs), fastMs: Math.round(r.fast.frameMs) }))
    // 빠른 프레임은 끄는 중에도 그대로
    expect(r.fast.scale).toBe(1)
    expect(r.fast.frameMs).toBeLessThan(40)
    // 느린 프레임(소프트웨어 GL 의 100% 화면): 끄는 동안 줄여 그려 훨씬 빠르다
    expect(r.measured.frameMs).toBeGreaterThan(40)
    expect(r.during.scale).toBeLessThan(1)
    const med = (a: number[]): number => a.slice().sort((x, y) => x - y)[a.length >> 1]
    expect(med(r.lowMs)).toBeLessThan(med(r.fullMs) * 0.6)
    // 줄여 그린 화면도 같은 그림(가장자리만 조금 무르다)
    expect(r.lowVsFull.mean).toBeLessThan(3)
    // 끄다 멈추면 저절로, 놓으면 바로 제 해상도
    expect(r.settled.scale).toBe(1)
    expect(r.draggingAgain.scale).toBeLessThan(1)
    expect(r.released.scale).toBe(1)
    expect(r.againVsFull.max).toBe(0)
  }, 180_000)

  it('⑨ 부호 있는 원본(0점이 있는 선형 16비트): 평균한 뒤에만 0 에서 자른다', async () => {
    const r = await s.run<Num>('signedSource')
    for (const k of ['small', 'big']) {
      // 맞춤 화면 · 분석 그림: 노이즈 없는 그림과 같은 밝기(화소마다 자른 뒤 평균하면 1.5배쯤 뜬다)
      expect(Math.abs(r[`${k}_fit`]), `${k} fit`).toBeLessThan(3)
      expect(r[`${k}_clean`], `${k} clean`).toBeGreaterThan(40)
      expect(r[`${k}_analysis`], `${k} analysis`).toBeGreaterThan(0.95)
      expect(r[`${k}_analysis`], `${k} analysis`).toBeLessThan(1.08)
      // 100%: 노이즈 줄이기를 끄면 검은 점(화소마다 자름), 켜면 사라지고 밝기 · 색이 참값 가까이
      expect(r[`${k}_offBlack`], `${k} off`).toBeGreaterThan(0.08)
      expect(r[`${k}_onBlack`], `${k} on`).toBeLessThan(0.005)
      expect(Math.abs(r[`${k}_onMean`]), `${k} mean`).toBeLessThan(6)
      expect(r[`${k}_onSat`], `${k} sat`).toBeLessThan(r[`${k}_offSat`] * 0.2)
    }
  }, 120_000)

  it('실수 판이 없는 기기에서도 돈다', async () => {
    const r = await s.run<Record<string, unknown>>('noFloat')
    expect((r.caps as { floatTargets: boolean }).floatTargets).toBe(false)
    expect((r.identity as Diff).max).toBeLessThanOrEqual(1)
    expect(r.exposure as number).toBeGreaterThan(0.1)
    expect(r.shadows as number).toBeGreaterThan(0.005)
    expect(r.glow as number).toBeGreaterThan(0.002)
    expect(r.texture as number).toBeGreaterThan(1.2)
    expect(r.linearAnalysisMax as number).toBeGreaterThan(3.5)
    expect(r.linearExposureDown as number).toBeGreaterThan(1.5)
    const steps = r.linearSteps as number[]
    for (let i = 1; i < 16; i++) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1])
  }, 120_000)

  it('페이지 오류가 없다', () => {
    expect(s.errors).toEqual([])
  })

  it.runIf(process.env.ENGINE_PERF)('⑥ 속도: 6000×4000 원본', async () => {
    const r = await s.run<Record<string, unknown>>('perf')
    console.log('[engine perf]', JSON.stringify(r), saveJson('perf', r))
    expect((r.renderFull as { size: number[] }).size).toEqual([6000, 4000])
    expect(r.abort).toBe('AbortError')
  }, 600_000)

  it.runIf(process.env.ENGINE_SHOTS)('그림 모음 저장', async () => {
    const r = await s.run<Record<string, string>>('shots')
    for (const [name, url] of Object.entries(r)) console.log('[engine shot]', savePng(name, url))
    expect(Object.keys(r).length).toBeGreaterThan(8)
  }, 600_000)
})
