// 가리기 흐름(화면 스레드): 편집값의 가리기 목록 → 워커 계산 → 렌더러 원본에 덮기.
// 네모는 목록 순서대로 쌓고, 모델 방식은 모델 없는 메우기로 먼저 덮은 뒤 뒤에서 하나씩 바꿔 끼운다(아래 「덮기」).
//
// 화면: useRedact(상태) · redact(동작). 좌표 · 방식은 편집값 params.redact 에 산다(실행 취소 · 저장 · 내보내기).
// 내보내기: holdRedact(renderer, params) 로 「다 덮였음」을 기다린 뒤 그린다 — 「표시만 보기」여도 파일에는 가려진다.
import { create } from 'zustand'
import { MAX_REDACT, type DecodedImage, type EditParams, type RedactColor, type RedactItem, type RedactMode, type Renderer, type SourcePatch } from '../core/types'
import { editor, runtime, useEditor } from '../state'
import { t } from '../ui/i18n'
import { UNIT_EDGE, WIDE_HOLE, regionFor, seedOf, writeReach, type Box } from './ops'
import { blendPatch, readRegion, readSource, shrunk, sourceBox, touching } from './pixels'
import type { Backend, FromWorker, RedactJob, ToWorker } from './protocol'

/** 메우기 모델(LaMa ONNX). 사용자가 「모델 받기」를 누를 때에만 받는다 */
export const MODEL_URL: string = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_LAMA_URL || 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx'
/** 모델 파일 크기(MB) — 받기 전 안내에 쓴다 */
export const MODEL_MB = 208
/** 조각이 이보다 크면 줄여서 계산한다 */
const REGION_MAX = 6_000_000
/** 덮을 네모가 이보다 크면 못 가린다(메모리) */
const PATCH_MAX = 12_000_000
/** 기억해 둘 계산 결과(개수 · 바이트) */
const CACHE_MAX = 120
const CACHE_BYTES = 256_000_000
const MIN_SIZE = 0.004

export type ModelState = 'none' | 'loading' | 'ready' | 'error'

export interface RedactState {
  /** 「부분」 탭 안의 칸 */
  sub: 'adjust' | 'redact'
  /** 표시만 보기(화소는 그대로) */
  marksOnly: boolean
  /** 네모 그리기 켬 */
  drawing: boolean
  activeId: string | null
  /** 끄는 중인 네모(그동안 그 자리는 원본) */
  dragId: string | null
  /** 새 네모의 방식 */
  mode: RedactMode
  /** 계산 중인 개수 */
  busy: number
  model: { state: ModelState; stage: 'download' | 'session'; loaded: number; total: number; backend: Backend | null; threads: number }
  /** 넓어서 뿌옇게 될 수 있는 것 */
  wide: Record<string, boolean>
  /** 못 가린 것(너무 넓음) */
  failed: Record<string, boolean>
  /** 마지막 실측(ms) — 사양 안내 · 시험 */
  timing: { downloadMs: number; sessionMs: number; inferMs: number; cached: boolean }
}

export const useRedact = create<RedactState>(() => ({
  sub: 'adjust',
  marksOnly: false,
  drawing: false,
  activeId: null,
  dragId: null,
  mode: 'fill',
  busy: 0,
  model: { state: 'none', stage: 'download', loaded: 0, total: 0, backend: null, threads: 0 },
  wide: {},
  failed: {},
  timing: { downloadMs: 0, sessionMs: 0, inferMs: 0, cached: false },
}))

const set = useRedact.setState
const get = useRedact.getState

// ───────── 워커 ─────────

// 빠른 방식(메우기 · 흐림 · 모자이크 · 단색)과 모델(받기 · 준비 · 추론)은 워커를 따로 쓴다 — 모델을 기다리지 않고 바로 가려지게
type Lane = 'fast' | 'model'
const workers: Record<Lane, Worker | null> = { fast: null, model: null }
let seq = 0
const waiting = new Map<number, { lane: Lane; resolve: (m: Extract<FromWorker, { type: 'done' }>) => void; reject: (err: Error & { modelFailed?: boolean }) => void }>()
let userAsked = false

function send(lane: Lane, m: ToWorker, transfer: Transferable[] = []): void {
  let worker = workers[lane]
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    workers[lane] = worker
    worker.onmessage = (e: MessageEvent<FromWorker>) => onWorker(e.data)
    worker.onerror = (e) => {
      console.warn('[가리기] 워커 오류', e.message)
      for (const [id, w] of waiting) {
        if (w.lane !== lane) continue
        w.reject(Object.assign(new Error(e.message || 'worker'), { modelFailed: lane === 'model' }))
        waiting.delete(id)
      }
      if (lane === 'model' && get().model.state === 'loading') modelFailed('other')
    }
  }
  worker.postMessage(m, transfer)
}

function modelFailed(reason: 'absent' | 'cancel' | 'network' | 'memory' | 'other'): void {
  set((s) => ({ model: { ...s.model, state: reason === 'absent' || reason === 'cancel' ? 'none' : 'error' } }))
  if (reason === 'absent') return
  const text =
    reason === 'cancel'
      ? t('모델 받기를 멈췄어요. 모델 없이 메워요.', 'Download stopped. Filling without the model.')
      : reason === 'memory'
        ? t('메모리가 모자라 모델을 못 써요. 모델 없이 메워요.', 'Not enough memory for the model. Filling without it.')
        : reason === 'network'
          ? t('모델을 받지 못했어요. 모델 없이 메워요.', 'Could not download the model. Filling without it.')
          : t('모델을 열지 못했어요. 모델 없이 메워요.', 'Could not start the model. Filling without it.')
  if (userAsked || reason !== 'cancel') editor().toast(text, reason === 'cancel' ? 'info' : 'error')
  schedule()
}

function onWorker(m: FromWorker): void {
  if (m.type === 'done') {
    waiting.get(m.id)?.resolve(m)
    waiting.delete(m.id)
  } else if (m.type === 'error') {
    waiting.get(m.id)?.reject(Object.assign(new Error(m.message), { modelFailed: m.modelFailed }))
    waiting.delete(m.id)
  } else if (m.type === 'model-progress') {
    set((s) => ({ model: { ...s.model, stage: m.stage, loaded: m.loaded, total: m.total } }))
  } else if (m.type === 'model-ready') {
    set((s) => ({
      model: { ...s.model, state: 'ready', backend: m.backend, threads: m.threads || s.model.threads },
      timing: m.sessionMs > 0 ? { ...s.timing, downloadMs: m.downloadMs, sessionMs: m.sessionMs, cached: m.cached } : s.timing,
    }))
    schedule()
  } else {
    if (m.reason !== 'absent' && m.reason !== 'cancel') console.warn('[가리기] 모델', m.reason, m.message)
    modelFailed(m.reason)
  }
}

function runJob(job: RedactJob): Promise<Extract<FromWorker, { type: 'done' }>> {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const lane: Lane = job.mode === 'model' ? 'model' : 'fast'
    waiting.set(id, { lane, resolve, reject })
    send(lane, { type: 'run', id, job }, [job.data.buffer])
  })
}

// ───────── 덮기 ─────────
//
// 네모는 목록 순서대로 쌓는다: 뒤 네모는 「앞 네모까지 덮인 그림」을 읽어 계산하고 그 위에 섞는다.
// 다른 네모 안의 값은 쓰지도 건드리지도 않는다(먼저 가린 곳이 다시 드러나지 않게).
// 모델 방식은 먼저 모델 없는 메우기로 덮어 두고(원본이 보이지 않게) 뒤에서 하나씩 계산해 바꿔 끼운다.

interface Computed {
  key: string
  id: string
  apply: SourcePatch
  bytes: number
}

let token = ''
let tokenImage: DecodedImage | null = null
/** 계산해 둔 네모. 사진을 오가도 남긴다(네모 id 는 사진마다 다르다). 넣은 차례 = 덜 쓴 차례 */
const cache = new Map<string, Computed | null>()
let cacheBytes = 0
let applied: Computed[] = []
let hold: { params: EditParams } | null = null
let holds = 0
let running: Promise<void> | null = null
/** 뒤에서 도는 모델 계산(하나씩) */
let modelTask: Promise<void> | null = null
let dirty = false
let lastError: Error | null = null

const modelOn = (): boolean => get().model.state === 'ready'

const boxKey = (b: Box): string => `${b.x0},${b.y0},${b.x1},${b.y1}`

const meets = (a: Box, b: Box): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0

function remember(key: string, c: Computed | null, live: Set<string>): void {
  const old = cache.get(key)
  if (old) cacheBytes -= old.bytes
  cache.delete(key)
  cache.set(key, c)
  if (c) cacheBytes += c.bytes
  for (const [k, v] of cache) {
    if (cache.size <= CACHE_MAX && cacheBytes <= CACHE_BYTES) break
    if (k === key || live.has(k)) continue
    if (v) cacheBytes -= v.bytes
    cache.delete(k)
  }
}

/** 다시 쓴 것은 맨 뒤로(오래 남게) */
function recall(key: string): Computed | null | undefined {
  if (!cache.has(key)) return undefined
  const c = cache.get(key) as Computed | null
  cache.delete(key)
  cache.set(key, c)
  return c
}

interface Step {
  item: RedactItem
  mode: RedactMode
  box: Box
  /** 읽을 조각 */
  region: Box
  /** 조각에 걸친 다른 네모 */
  others: Box[]
  /** 조각에 걸친, 앞서 덮은 것 */
  prior: Computed[]
  key: string
}

async function compute(img: DecodedImage, step: Step): Promise<Computed | null> {
  const { item, mode, box, region: r } = step
  const unit = Math.max(img.width, img.height) / UNIT_EDGE
  const f = Math.max(1, Math.ceil(Math.sqrt(((r.x1 - r.x0) * (r.y1 - r.y0)) / REGION_MAX)))
  const { w, h } = shrunk(r, f)
  const prior = step.prior.map((c) => c.apply)
  const job: RedactJob = {
    mode,
    w,
    h,
    data: readRegion(img, r, f, prior),
    box: { x0: (box.x0 - r.x0) / f, y0: (box.y0 - r.y0) / f, x1: (box.x1 - r.x0) / f, y1: (box.y1 - r.y0) / f },
    avoid: step.others.map((b) => ({ x0: (b.x0 - r.x0) / f, y0: (b.y0 - r.y0) / f, x1: (b.x1 - r.x0) / f, y1: (b.y1 - r.y0) / f })),
    unit: unit / f,
    strength: item.strength,
    color: item.color,
    seed: seedOf(item.id),
  }
  set((s) => ({ busy: s.busy + 1 }))
  try {
    const res = await runJob(job)
    if (res.inferMs) set((s) => ({ timing: { ...s.timing, inferMs: res.inferMs ?? 0 } }))
    const wide = mode === 'model' && res.holeRatio > WIDE_HOLE
    if (!!get().wide[item.id] !== wide) set((s) => ({ wide: { ...s.wide, [item.id]: wide } }))
    const apply = blendPatch(img, r, f, { rgb: res.rgb, alpha: res.alpha, w, h }, box, prior, step.others)
    return apply ? { key: step.key, id: item.id, apply, bytes: apply.data.byteLength } : null
  } finally {
    set((s) => ({ busy: Math.max(0, s.busy - 1) }))
  }
}

/** 지금 화면(또는 내보내기)에 덮여 있어야 할 것 */
function wanted(): { img: DecodedImage; renderer: Renderer; params: EditParams; items: RedactItem[]; docId: string } | null {
  const s = editor()
  const r = runtime.renderer
  const d = s.docs.find((x) => x.id === s.currentId)
  if (!r || !r.patchSource || !d || s.shownId !== d.id || d.status !== 'ready') return null
  const img = runtime.decoded.get(d.id)
  if (!img || img.width !== d.width || img.height !== d.height) return null
  const next = `${d.id}:${s.imageRev}`
  if (next !== token || img !== tokenImage) {
    // 새 그림 — 렌더러는 덮은 것을 이미 비웠다
    token = next
    tokenImage = img
    applied = []
    set({ wide: {}, failed: {} })
  }
  const params = hold ? hold.params : s.exportParams(d.id)
  const st = get()
  const marks = !hold && st.marksOnly && st.sub === 'redact' && s.tab === 'mask' && !s.dialog
  const items = marks ? [] : params.redact.filter((x) => x.on && (hold || x.id !== st.dragId))
  return { img, renderer: r, params, items, docId: d.id }
}

/** 한 네모의 계산 계획. 열쇠에는 결과를 바꾸는 것이 다 들어간다(네모 · 방식 · 걸친 다른 네모 · 앞서 덮은 것) */
function stepFor(img: DecodedImage, item: RedactItem, mode: RedactMode, box: Box, boxes: Box[], index: number, before: Computed[]): Step {
  const unit = Math.max(img.width, img.height) / UNIT_EDGE
  const region = regionFor(mode, box, img.width, img.height, unit, item.strength)
  // 모델은 넓게 읽지만(3배) 바꾸는 곳은 네모 둘레뿐이다 — 멀리 있는 네모 때문에 다시 계산하지 않게 둘레만 본다
  const reach = writeReach(box.x1 - box.x0, box.y1 - box.y0, unit)
  const zone = mode === 'model' ? { x0: box.x0 - reach, y0: box.y0 - reach, x1: box.x1 + reach, y1: box.y1 + reach } : region
  const others = boxes.filter((b, i) => i !== index && meets(b, zone))
  const prior = touching(before, region)
  const deps = touching(before, zone)
  const dep = others.length + deps.length > 0 ? seedOf(`${others.map(boxKey).join(';')}#${deps.map((c) => c.key).join(';')}`) : 0
  const key = `${item.id}|${img.pixels.type}${img.width}x${img.height}|${mode}|${boxKey(box)}|${mode === 'blur' || mode === 'mosaic' ? item.strength : ''}|${mode === 'solid' ? item.color : ''}|${dep}`
  return { item, mode, box, region, others, prior, key }
}

async function pass(): Promise<void> {
  const w = wanted()
  if (!w) return
  const mine = token
  const list: Computed[] = []
  const failed: Record<string, boolean> = {}
  const boxes = w.items.map((item) => sourceBox(item, w.params.geometry, w.img.width, w.img.height))
  const live = new Set(applied.map((a) => a.key))
  /** 모델로 바꿔 끼울 첫 네모 */
  let pending: Step | null = null
  for (let i = 0; i < w.items.length; i++) {
    const item = w.items[i]
    const box = boxes[i]
    if ((box.x1 - box.x0) * (box.y1 - box.y0) > PATCH_MAX) {
      failed[item.id] = true
      continue
    }
    let step = stepFor(w.img, item, item.mode === 'model' && !modelOn() ? 'fill' : item.mode, box, boxes, i, list)
    let c = recall(step.key)
    if (c === undefined && step.mode === 'model') {
      // 모델 결과가 아직 없다 — 모델 없는 메우기로 먼저 덮는다
      pending ??= step
      step = stepFor(w.img, item, 'fill', box, boxes, i, list)
      c = recall(step.key)
    }
    if (c === undefined) {
      c = await compute(w.img, step)
      if (token !== mine) return
      remember(step.key, c, live)
    }
    if (c) {
      list.push(c)
      live.add(c.key)
    }
  }
  if (token !== mine || dirty) return
  const before = get().failed
  if (Object.keys(failed).join() !== Object.keys(before).join()) {
    set({ failed })
    if (Object.keys(failed).length > 0) editor().toast(t('너무 넓은 곳은 가리지 못했어요. 나눠서 표시해 주세요.', 'An area is too large to cover. Split it into smaller boxes.'), 'error')
  }
  const same = list.length === applied.length && list.every((c, i) => c === applied[i])
  if (!same) {
    const keep = new Set(list)
    const restore = applied.filter((a) => !keep.has(a)).map((a) => readSource(w.img, { x0: a.apply.x, y0: a.apply.y, x1: a.apply.x + a.apply.width, y1: a.apply.y + a.apply.height }))
    w.renderer.patchSource?.(
      list.map((c) => c.apply),
      restore,
    )
    applied = list
    if (!hold && list.length > 0) runtime.redrawThumb?.(w.docId)
  }
  if (pending && !modelTask) startModel(w.img, pending)
}

/** 모델 계산 하나를 뒤에서 돌린다. 끝나면 결과를 기억하고 다시 맞춘다 */
function startModel(img: DecodedImage, step: Step): void {
  modelTask = (async () => {
    try {
      const c = await compute(img, step)
      remember(step.key, c, new Set(applied.map((a) => a.key)))
    } catch (err) {
      const e = err as Error & { modelFailed?: boolean }
      // 모델이 죽었다 — 모델 없는 메우기로 남긴다
      if (e.modelFailed && modelOn()) modelFailed('memory')
      else if (!e.modelFailed) console.warn('[가리기] 모델 계산 실패', err)
      if (!e.modelFailed) set((s) => ({ model: { ...s.model, state: 'error' } }))
    } finally {
      modelTask = null
      schedule()
    }
  })()
}

function schedule(): void {
  dirty = true
  if (running) return
  running = (async () => {
    // 같은 틱의 여러 변화는 한 번에
    await Promise.resolve()
    while (dirty) {
      dirty = false
      try {
        await pass()
        lastError = null
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
        console.warn('[가리기] 실패', err)
      }
    }
    running = null
  })()
}

/**
 * 내보내기용: 그 편집값의 가리기가 렌더러 원본에 다 덮일 때까지 기다린다(「표시만 보기」여도 덮는다).
 * 돌려주는 함수를 그린 뒤에 부른다. 못 덮으면 던진다 — 가려지지 않은 파일이 나가지 않게
 */
export async function holdRedact(renderer: Renderer, params: EditParams, opts: { draft?: boolean } = {}): Promise<() => void> {
  const on = params.redact.filter((x) => x.on)
  if (on.length === 0 && applied.length === 0 && !hold) return () => {}
  if (renderer !== runtime.renderer || !renderer.patchSource) {
    if (on.length > 0) throw new Error('redact: 이 렌더러에는 가리기를 그릴 수 없다')
    return () => {}
  }
  holds++
  hold = { params }
  const release = (): void => {
    holds--
    if (holds > 0) return
    hold = null
    schedule()
  }
  try {
    await renderer.whenReady?.()
    schedule()
    // draft(작은 그림): 모델 계산은 기다리지 않는다 — 모델 없는 메우기로 덮인 채 그린다
    if (opts.draft) while (running) await running
    else await idle()
    const w = wanted()
    const ok = !!w && !lastError && Object.keys(get().failed).length === 0 && applied.length === on.length && on.every((x, i) => applied[i].id === x.id)
    if (!ok) throw new Error('redact: 가릴 곳을 다 덮지 못했다')
  } catch (err) {
    release()
    throw err
  }
  return release
}

/** 지금 계산이 끝날 때까지(시험 · 확인용) */
export async function redactSettled(): Promise<void> {
  await Promise.resolve()
  await idle()
}

/** 덮기와 뒤에서 도는 모델 계산이 다 끝날 때까지 */
async function idle(): Promise<void> {
  while (running || modelTask) await (running ?? modelTask)
}

// ───────── 상태 지켜보기 ─────────

let sig = ''
let booted = false

/** 스토어를 지켜보며 덮기를 맞춘다. 여러 번 불러도 한 번만 */
export function bootRedact(): void {
  if (booted) return
  booted = true
  runtime.holdSource = (r, p) => holdRedact(r, p, { draft: true })
  const check = (): void => {
    const s = editor()
    const d = s.docs.find((x) => x.id === s.currentId)
    const st = get()
    const g = d?.params.geometry
    const next = [s.currentId, s.shownId, s.imageRev, d?.status, d?.width, s.tab, s.dialog, st.sub, st.marksOnly, st.dragId, st.model.state, g?.rotate90, g?.flipH, g?.flipV, d?.disabled.join()].join('|')
    const list = d?.params.redact
    if (next === sig && list === lastList) return
    sig = next
    lastList = list
    // 받아 둔 모델이 있으면 조용히 연다(내려받지는 않는다)
    if (list?.some((x) => x.on && x.mode === 'model') && st.model.state === 'none' && !probed) {
      probed = true
      loadModel(false)
    }
    if (st.activeId && !list?.some((x) => x.id === st.activeId)) set({ activeId: null })
    schedule()
  }
  useEditor.subscribe(check)
  useRedact.subscribe(check)
  check()
}

let lastList: RedactItem[] | undefined
let probed = false

// ───────── 동작 ─────────

const L_ADD = { ko: '가릴 곳 더하기', en: 'Add cover' }
const L_DEL = { ko: '가릴 곳 지우기', en: 'Remove cover' }
const L_EDIT = { ko: '가릴 곳 바꾸기', en: 'Change cover' }
const L_MODE = { ko: '가리는 방식', en: 'Cover style' }

const uid = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** 네모를 그림 안으로(너무 작으면 키운다) */
export function fitBox(b: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const x0 = clamp01(Math.min(b.x, b.x + b.w))
  const y0 = clamp01(Math.min(b.y, b.y + b.h))
  const x1 = clamp01(Math.max(b.x, b.x + b.w))
  const y1 = clamp01(Math.max(b.y, b.y + b.h))
  const w = Math.max(MIN_SIZE, x1 - x0)
  const h = Math.max(MIN_SIZE, y1 - y0)
  return { x: Math.min(x0, 1 - w), y: Math.min(y0, 1 - h), w, h }
}

function loadModel(asked: boolean): void {
  userAsked = asked
  set((s) => ({ model: { ...s.model, state: 'loading', stage: 'download', loaded: 0, total: 0 } }))
  send('model', { type: 'model-load', url: MODEL_URL, cachedOnly: !asked })
}

export const redact = {
  setSub(sub: RedactState['sub']): void {
    set({ sub, drawing: sub === 'redact' && (editor().current()?.params.redact.length ?? 0) === 0 })
  },
  setMarksOnly(marksOnly: boolean): void {
    set({ marksOnly })
  },
  setDrawing(drawing: boolean): void {
    set({ drawing })
  },
  setActive(id: string | null): void {
    set({ activeId: id })
  },
  setDrag(id: string | null): void {
    set({ dragId: id })
  },
  /** 네모 더하기. 가득 찼으면 null */
  add(box: { x: number; y: number; w: number; h: number }): string | null {
    const s = editor()
    const d = s.current()
    if (!d) return null
    if (d.params.redact.length >= MAX_REDACT) {
      s.toast(t(`가릴 곳은 ${MAX_REDACT}개까지 표시할 수 있어요.`, `You can mark up to ${MAX_REDACT} areas.`), 'info')
      return null
    }
    const id = uid()
    const item: RedactItem = { id, on: true, mode: get().mode, strength: 50, color: 'black', ...fitBox(box) }
    s.update((p) => ({ ...p, redact: [...p.redact, item] }))
    s.commit(L_ADD)
    set({ activeId: id })
    return id
  },
  /** 끄는 중에는 commit 없이, 놓을 때 commit: true */
  update(id: string, patch: Partial<Omit<RedactItem, 'id'>>, opts: { commit?: boolean; label?: { ko: string; en: string } } = {}): void {
    const s = editor()
    s.update((p) => {
      const cur = p.redact.find((x) => x.id === id)
      if (!cur) return p
      const next = { ...cur, ...patch }
      const fitted = 'x' in patch || 'y' in patch || 'w' in patch || 'h' in patch ? { ...next, ...fitBox(next) } : next
      return { ...p, redact: p.redact.map((x) => (x.id === id ? fitted : x)) }
    })
    if (opts.commit) s.commit(opts.label ?? L_EDIT)
  },
  remove(id: string): void {
    const s = editor()
    s.update((p) => (p.redact.some((x) => x.id === id) ? { ...p, redact: p.redact.filter((x) => x.id !== id) } : p))
    s.commit(L_DEL)
    if (get().activeId === id) set({ activeId: null })
  },
  /** 방식 고르기: 고른 네모가 있으면 그것을, 그리고 다음에 그릴 네모의 방식도 */
  setMode(mode: RedactMode): void {
    const id = get().activeId
    set({ mode })
    if (id) redact.update(id, { mode }, { commit: true, label: L_MODE })
    // 받아 둔 모델이 있으면 바로 연다. 없으면 「모델 받기」 단추를 기다린다
    if (mode === 'model' && get().model.state === 'none') loadModel(false)
  },
  setColor(color: RedactColor): void {
    const id = get().activeId
    if (id) redact.update(id, { color }, { commit: true, label: L_MODE })
  },
  /** 모델 받기(208MB) + 준비 — 사용자가 단추를 눌렀을 때 */
  downloadModel(): void {
    if (get().model.state === 'loading' || get().model.state === 'ready') return
    loadModel(true)
  },
  cancelModel(): void {
    if (get().model.state === 'loading') send('model', { type: 'model-cancel' })
  },
}
