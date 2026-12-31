// 편집기 스토어(zustand). 패널 · 오버레이 · 대화창이 이 파일의 함수만으로 일한다.
//
//   읽기      useEditor((s) => …) · selectors.ts 의 훅(useDoc · useParams · useValue …)
//   편집      setValue(path, v, { commit }) · update(fn) → commit(label) · setParams · applyTone
//   기록      undo · redo · jumpTo · resetAll · resetPaths · isChanged · setEnabled
//   자동      applyAuto(concept, strength)          필터  setLook(id, strength)
//   도구      setTab · setTool · setFlags · toggleFlag · setActiveMask · addMask · updateMask · removeMask
//   기하      rotate90 · flip · displayGeometry()
//   그리기    getRenderer() · renderParams() · resolved() · viewTransform() · outSize()
//   LUT       addLut · addLutFile · removeLut       복사  copySettings · pasteSettings · syncTo
//   프리셋    savePreset · applyPreset · renamePreset · deletePreset
//   화면      toast · openDialog · closeDialog · setCollapsed
//
// 한 부품만 쓰는 상태(펼친 칸, 끄는 중 좌표 등)는 그 부품의 useState 에 둔다 — 이 파일은 여럿이 같이 쓰는 것만.
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { DEFAULT_FLAGS, defaultMask, defaultParams } from '../core/defaults'
import { flipView, orientedSize, outputSize, rotateView, rotatedBounds, shrinkCrop, type Size } from '../core/geometry'
import { getAt, paramsEqual, sanitizeParams, setAt } from '../core/params'
import {
  MAX_MASKS,
  type DecodedImage,
  type EditParams,
  type Geometry,
  type Histogram,
  type LocalMask,
  type LocalText,
  type Lut3D,
  type MaskAdjust,
  type MaskType,
  type Renderer,
  type ResolvedParams,
  type TonePatch,
  type ViewFlags,
  type ViewTransform,
} from '../core/types'
import { flipRedact, turnRedact } from '../redact/turn'
import { t } from '../ui/i18n'
import { CubeError, analyze, applyPatch, autoAdjust, decoder, parseCube, rawDetail, resolveParams } from './modules'
import { idbAll, idbDelete, idbGet, idbPut, loadPrefs, savePrefs } from './persist'
import { putEdit, putEditNow, recoverEdits } from './pending'
import { abortLoading, forgetDecoded, recallDecoded, rememberDecoded, runtime } from './runtime'
import type {
  AutoState,
  ClipboardEntry,
  DialogId,
  Doc,
  HistoryEntry,
  Label,
  PanelTab,
  SettingsScope,
  ToastItem,
  Tool,
  UserPreset,
  ValueOptions,
  ViewState,
  ViewportBox,
} from './types'
import { SCALE_EPS, toTransform, zoomAt } from './view'

const MAX_HISTORY = 200
const THUMB_EDGE = 192
const SAVE_DELAY = 500
const THUMB_DELAY = 700
const ANALYSIS_EDGE = 256
/** 보기 창 둘레 여백(CSS 화소) */
const PAD_WIDE = 20
const PAD_NARROW = 8
const PAD_CROP = 36
const NARROW_BOX = 600

const DEFAULTS: EditParams = defaultParams()

const L = (ko: string, en: string): LocalText => ({ ko, en })
const L_ORIGINAL = L('원본', 'Original')
const L_RESUMED = L('이어서 편집', 'Resumed')
const L_EDIT = L('편집', 'Edit')
const L_RESET = L('처음으로', 'Reset')
const L_CROP = L('자르기', 'Crop')
const L_PASTE = L('설정 붙여넣기', 'Paste settings')
const L_SYNC = L('설정 맞추기', 'Sync settings')
const L_AUTO = L('자동', 'Auto')
const L_LOOK = L('필터', 'Look')
const L_ROTATE = L('돌리기', 'Rotate')
const L_FLIP = L('뒤집기', 'Flip')
const L_MASK_ADD = L('부분 보정 더하기', 'Add mask')
const L_MASK_DEL = L('부분 보정 지우기', 'Remove mask')

// 디코더가 알려 주는 실패 까닭(DecodeError.code) → 안내 글(까닭 + 다음 할 일)
const OPEN_ERRORS: Record<string, LocalText> = {
  unsupported: L(
    '이 형식은 아직 열 수 없어요. 카메라 프로그램에서 DNG 나 JPG 로 바꾼 뒤 다시 열어 보세요.',
    'This format is not supported yet. Convert it to DNG or JPG with your camera software and open it again.',
  ),
  corrupt: L(
    '파일이 깨졌거나 복사가 중간에 끊긴 것 같아요. 메모리 카드에서 다시 복사한 뒤 열어 보세요.',
    'The file looks damaged or incompletely copied. Copy it from the memory card again and reopen it.',
  ),
  memory: L(
    '사진이 커서 이 기기의 메모리로는 열지 못했어요. 다른 탭과 프로그램을 닫고 다시 시도해 주세요.',
    'The photo is too large for the memory available on this device. Close other tabs and apps, then try again.',
  ),
  failed: L(
    '이 파일을 열지 못했어요. 파일이 깨졌거나 아직 지원하지 않는 형식일 수 있어요. 다른 프로그램에서 열리는지 확인해 주세요.',
    'This file could not be opened. It may be damaged or in a format that is not supported yet. Check that it opens in another app.',
  ),
}

const errorCode = (err: unknown): string => {
  const code = err !== null && typeof err === 'object' ? (err as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : 'failed'
}

const toLabel = (label: Label | undefined, fallback: LocalText): LocalText => (label === undefined ? fallback : typeof label === 'string' ? { ko: label, en: label } : label)

const uid = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)

const noAuto = (): AutoState => ({ concept: null, strength: 100, before: {} })

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const keyOf = (file: File): string => `${file.name}|${file.size}|${file.lastModified}`

function newDoc(file: File): Doc {
  const params = defaultParams()
  return {
    id: uid(),
    key: keyOf(file),
    file,
    name: file.name,
    meta: null,
    thumb: null,
    params,
    history: [{ label: L_ORIGINAL, params, auto: noAuto(), disabled: [] }],
    historyIndex: 0,
    dirty: false,
    auto: noAuto(),
    disabled: [],
    status: 'queued',
    progress: null,
    error: null,
    previewOnly: false,
    linearSource: false,
    kind: null,
    width: 0,
    height: 0,
    stats: null,
  }
}

interface SavedEdit {
  params: unknown
  auto?: AutoState
  disabled?: string[]
  savedAt: number
}

/** 패치의 끝 값들을 경로로 편다(배열은 통째로 한 값) */
function leafPaths(node: unknown, prefix = ''): [string, unknown][] {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return prefix ? [[prefix, node]] : []
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => (v === undefined ? [] : leafPaths(v, prefix ? `${prefix}.${k}` : k)))
}

/**
 * 그 문서의 「처음 값」. RAW(선형)는 카메라가 하던 선명 · 노이즈 줄이기 몫을 세부에 넣고 시작한다 — 처음으로 · 바뀜 점의 기준.
 * 그 밖은 아무것도 하지 않는 기본값
 */
export function baseParams(doc: Pick<Doc, 'kind' | 'linearSource' | 'meta'> | null | undefined): EditParams {
  if (!doc || doc.kind !== 'raw' || !doc.linearSource) return DEFAULTS
  return { ...DEFAULTS, detail: rawDetail(doc.meta) }
}

/** 꺼 둔 구역을 기본값으로 본 편집값 */
export function effectiveParams(doc: Pick<Doc, 'params' | 'disabled'>): EditParams {
  if (doc.disabled.length === 0) return doc.params
  return doc.disabled.reduce((p, path) => setAt(p, path, structuredClone(getAt(DEFAULTS, path))), doc.params)
}

/** 설정 넣기: source 의 값에서 기하 · 부분 보정은 scope 가 켰을 때만 가져온다 */
export function mergeSettings(target: EditParams, source: EditParams, scope: SettingsScope = {}, size?: Size): EditParams {
  const src = structuredClone(source)
  // 받은 틀을 대상 사진 크기에 다시 맞춘다
  const geometry = scope.geometry ? (size ? fitGeometry(src.geometry, size.width, size.height) : src.geometry) : target.geometry
  // 가리기는 사진마다 따로 — 다른 사진의 것을 가져오지 않는다
  return { ...src, geometry, masks: scope.masks ? src.masks : target.masks, redact: target.redact }
}

const fitted = new WeakMap<Geometry, { width: number; height: number; out: Geometry }>()
const safeParams = new WeakMap<EditParams, EditParams>()

/** 틀이 그림 밖이면 중심을 둔 채 줄인 기하(안이면 같은 객체). width · height = 원본 화소 */
export function fitGeometry(g: Geometry, width: number, height: number): Geometry {
  if (width <= 0 || height <= 0) return g
  const hit = fitted.get(g)
  if (hit && hit.width === width && hit.height === height) return hit.out
  const o = orientedSize(g, width, height)
  const crop = shrinkCrop(g.crop, o.width, o.height, g)
  const out = crop === g.crop ? g : { ...g, crop }
  fitted.set(g, { width, height, out })
  return out
}

export interface EditorState {
  // ───────── 문서 ─────────
  docs: Doc[]
  currentId: string | null
  /** 필름스트립에서 같이 고른 문서(설정 맞추기 대상) */
  selection: string[]
  /** 렌더러에 그림이 올라가 있는 문서 */
  shownId: string | null
  /** renderer.setImage 를 부를 때마다 1 오른다(미리보기 다시 그리기 신호) */
  imageRev: number
  rendererReady: boolean
  rendererError: LocalText | null
  // ───────── 도구 · 보기 ─────────
  tool: Tool
  tab: PanelTab
  flags: ViewFlags
  activeMaskId: string | null
  view: ViewState
  box: ViewportBox
  histogram: Histogram | null
  // ───────── 자료 ─────────
  luts: Lut3D[]
  clipboard: ClipboardEntry | null
  presets: UserPreset[]
  // ───────── 화면 ─────────
  toasts: ToastItem[]
  dialog: DialogId | null
  collapsed: Record<string, boolean>

  // 문서
  /** 지금 문서(없으면 null) */
  current(): Doc | null
  /** 여러 장 열기. 이미 연 파일은 그 문서로 간다 */
  openFiles(files: Iterable<File>): Promise<void>
  selectDoc(id: string): void
  /** 앞(-1) · 뒤(1) 사진 */
  stepDoc(dir: 1 | -1): void
  closeDoc(id: string): void
  /** 실패한 문서 다시 열기 */
  retryDoc(id: string): void
  /** 그 문서를 띄우고 그림이 다 올라오면 true(실패 · 다른 문서로 넘어감 = false). 여러 장을 차례로 내보낼 때 */
  showDoc(id: string): Promise<boolean>
  toggleSelect(id: string): void
  clearSelection(): void

  // 편집
  /** 끄는 중 값 바꾸기(기록 안 남김). 놓을 때 commit() */
  update(fn: (p: EditParams) => EditParams, docId?: string): void
  /** 기록 한 칸. 바뀐 게 없으면 false */
  commit(label?: Label, docId?: string): boolean
  /** 경로로 값 하나 바꾸기. 예: setValue('light.exposure', 0.5, { commit: true }) · setValue('hsl.sat.3', -20) */
  setValue(path: string, value: unknown, opts?: ValueOptions): void
  /** 편집값 통째로 바꾸기 */
  setParams(next: EditParams, opts?: ValueOptions): void
  /** 구역 값 바꿔 넣기(looks 의 applyPatch) */
  applyTone(patch: TonePatch, opts?: ValueOptions): void
  undo(): void
  redo(): void
  canUndo(): boolean
  canRedo(): boolean
  /** 기록의 그 칸으로 */
  jumpTo(index: number): void
  resetAll(): void
  /** 경로들을 기본값으로. 예: resetPaths(['light']) · resetPaths(['effects.grain', 'effects.grainSize']) */
  resetPaths(paths: string[], label?: Label): void
  /** 경로들 가운데 기본값과 다른 것이 있는가(바뀜 점) */
  isChanged(paths: string[]): boolean
  /** 구역 켜고 끄기(눈 단추). 끄면 그릴 때 그 경로를 기본값으로 본다 */
  setEnabled(paths: string[], on: boolean): void
  isEnabled(paths: string[]): boolean

  // 자동 · 필터
  /** 자동조정 걸기. concept null = 자동 끄기. 분석이 아직이면 false */
  applyAuto(concept: string | null, strength?: number, opts?: ValueOptions): boolean
  setLook(id: string | null, strength?: number, opts?: ValueOptions): void

  // 도구 · 탭 · 깃발
  /** 탭 바꾸기. crop · mask 탭은 같은 이름의 도구를 켠다 */
  setTab(tab: PanelTab): void
  /** 도구 바꾸기. crop · mask 는 탭도 따라간다. wbpick 은 탭을 그대로 둔다 */
  setTool(tool: Tool): void
  setFlags(f: Partial<ViewFlags>): void
  toggleFlag(name: 'before' | 'clipWarn' | 'split'): void
  setActiveMask(id: string | null): void
  /** 부분 보정 더하기. 가득 찼으면 null. init = 처음 자리 · 크기(없으면 그림 가운데) */
  addMask(type: MaskType, init?: Partial<Omit<LocalMask, 'id' | 'type' | 'adj'>>): string | null
  updateMask(id: string, patch: Partial<Omit<LocalMask, 'adj'>> & { adj?: Partial<MaskAdjust> }, opts?: ValueOptions): void
  removeMask(id: string): void

  // 기하
  /** 보이는 그림을 90도(1 = 시계, -1 = 반시계) */
  rotate90(dir: 1 | -1): void
  flip(axis: 'h' | 'v'): void
  /** 화면용 기하. 자르기 도구에서는 crop 이 그림 전체(rotatedBounds), 그 밖에는 편집값 그대로 */
  displayGeometry(): Geometry

  // 그리기
  getRenderer(): Renderer | null
  /** 그릴 편집값(꺼 둔 구역 반영 + 화면용 기하). 내보내기는 exportParams() */
  renderParams(docId?: string): EditParams
  /** 내보낼 편집값(꺼 둔 구역 반영, 진짜 자르기) */
  exportParams(docId?: string): EditParams
  /** 엔진에 줄 값 = resolveParams(renderParams) */
  resolved(docId?: string): ResolvedParams
  /** 화면에 그리는 결과 그림 크기(원본 해상도, 화면용 기하 기준) */
  outSize(): Size
  viewTransform(): ViewTransform
  viewPad(): number
  setBox(box: ViewportBox): void
  setView(v: Partial<ViewState>): void
  fitView(): void
  /** 배율 맞추기(1 = 100%). anchor = 보기 창 CSS 좌표 */
  zoomTo(scale: number, anchor?: { x: number; y: number }): void
  zoomBy(factor: number, anchor?: { x: number; y: number }): void
  /** 화면 CSS 화소만큼 그림을 끈다 */
  panBy(dx: number, dy: number): void
  setHistogram(h: Histogram | null): void
  /** 보기 창이 렌더러를 만들거나 버릴 때 */
  attachRenderer(r: Renderer | null, error?: LocalText): void

  // LUT
  addLut(lut: Lut3D): void
  /** .cube 파일 읽어 더하기. 실패하면 null */
  addLutFile(file: File): Promise<Lut3D | null>
  removeLut(id: string): void

  // 설정 복사
  copySettings(): void
  /** 복사한 설정 넣기. 기하 · 부분 보정은 scope 로 켤 때만 */
  pasteSettings(scope?: SettingsScope): void
  /** 지금 문서의 설정을 다른 문서들에 넣기 */
  syncTo(docIds: string[], scope?: SettingsScope): void

  // 프리셋
  savePreset(name: string, scope?: SettingsScope): UserPreset | null
  applyPreset(id: string): void
  renamePreset(id: string, name: string): void
  deletePreset(id: string): void

  // 화면
  toast(text: string, kind?: ToastItem['kind'], action?: ToastItem['action']): number
  dismissToast(id: number): void
  openDialog(id: DialogId): void
  closeDialog(): void
  setCollapsed(key: string, collapsed: boolean): void
}

const prefs = loadPrefs()
let toastSeq = 0
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** 미뤄 둔 저장을 지금 한다(스토어를 만들 때 채운다). leaving = 화면이 사라지는 중 */
let saveNow: (id: string, leaving?: boolean) => void = () => undefined
let thumbTimer: ReturnType<typeof setTimeout> | null = null
let lastPlainTab: PanelTab = 'auto'

export const useEditor = create<EditorState>()(
  subscribeWithSelector((set, get) => {
    const findDoc = (id?: string | null): Doc | null => {
      const s = get()
      const want = id ?? s.currentId
      return want ? (s.docs.find((d) => d.id === want) ?? null) : null
    }

    const patchDoc = (id: string, patch: Partial<Doc>): void => {
      set((s) => ({ docs: s.docs.map((d) => (d.id === id ? { ...d, ...patch } : d)) }))
    }

    const scheduleSave = (id: string): void => {
      scheduleThumb(id)
      const old = saveTimers.get(id)
      if (old) clearTimeout(old)
      saveTimers.set(
        id,
        setTimeout(() => saveNow(id), SAVE_DELAY),
      )
    }

    // 미뤄 둔 저장이 있을 때만 쓴다
    saveNow = (id, leaving = false) => {
      const timer = saveTimers.get(id)
      if (timer === undefined) return
      clearTimeout(timer)
      saveTimers.delete(id)
      const d = findDoc(id)
      if (!d) return
      const head = d.history[d.historyIndex]
      const savedAt = Date.now()
      const untouched = paramsEqual(head.params, baseParams(d)) && head.disabled.length === 0
      const value = untouched ? null : ({ params: head.params, auto: head.auto, disabled: head.disabled, savedAt } satisfies SavedEdit)
      if (leaving) putEditNow(d.key, value, savedAt)
      else void putEdit(d.key, value)
    }

    // 편집한 모습으로 필름스트립 그림을 다시 그린다(화면에 떠 있는 문서만)
    const scheduleThumb = (id: string): void => {
      if (thumbTimer) clearTimeout(thumbTimer)
      thumbTimer = setTimeout(() => {
        thumbTimer = null
        const usable = (): { d: Doc; r: NonNullable<typeof runtime.renderer> } | null => {
          const s = get()
          const d = findDoc(id)
          const r = runtime.renderer
          return !d || !r || s.currentId !== id || s.shownId !== id || d.status !== 'ready' || !r.hasImage() ? null : { d, r }
        }
        const first = usable()
        if (!first) return
        const params = get().exportParams(id)
        // 가릴 곳은 「표시만」으로 보는 중에도 가린 모습으로 그린다
        void (async () => {
          let release: (() => void) | null = null
          try {
            if (runtime.holdSource && params.redact.some((x) => x.on)) release = await runtime.holdSource(first.r, params)
            const now = usable()
            if (!now) return
            const data = now.r.renderThumb(resolveParams(params, { linearSource: now.d.linearSource }), THUMB_EDGE)
            const url = await imageDataToUrl(data)
            const doc = findDoc(id)
            if (!doc) {
              URL.revokeObjectURL(url)
              return
            }
            if (doc.thumb) URL.revokeObjectURL(doc.thumb)
            patchDoc(id, { thumb: url })
          } catch (err) {
            console.warn('[작은 그림] 다시 그리기 실패', err)
          } finally {
            release?.()
          }
        })()
      }, THUMB_DELAY)
    }

    runtime.redrawThumb = scheduleThumb

    const pushHistory = (d: Doc, entry: HistoryEntry): Pick<Doc, 'history' | 'historyIndex'> => {
      let history = [...d.history.slice(0, d.historyIndex + 1), entry]
      if (history.length > MAX_HISTORY) history = [history[0], ...history.slice(history.length - MAX_HISTORY + 1)]
      return { history, historyIndex: history.length - 1 }
    }

    const goTo = (d: Doc, index: number): void => {
      const e = d.history[index]
      if (!e) return
      patchDoc(d.id, { params: e.params, auto: e.auto, disabled: e.disabled, historyIndex: index, dirty: false })
      const s = get()
      if (s.activeMaskId && !e.params.masks.some((m) => m.id === s.activeMaskId)) get().setActiveMask(null)
      scheduleSave(d.id)
    }

    // ───────── 그림 올리기 ─────────

    const runAnalysis = (id: string, whiteLevel: number): void => {
      const r = runtime.renderer
      const d = findDoc(id)
      if (!r || !d || get().shownId !== id || d.status !== 'ready' || d.stats) return
      try {
        const stats = analyze(r.readAnalysis(ANALYSIS_EDGE), { meta: d.meta ?? undefined, linearSource: d.linearSource, whiteLevel })
        patchDoc(id, { stats })
      } catch (err) {
        // 분석이 없어도 손으로 하는 편집은 된다
        console.warn('[분석] 실패', err)
      }
    }

    const showImage = (id: string, img: DecodedImage, preview: boolean): void => {
      const r = runtime.renderer
      if (!r || get().currentId !== id) return
      r.setImage(img)
      const linearSource = img.pixels.type === 'u16' && img.pixels.linear
      set((s) => ({
        shownId: id,
        imageRev: s.imageRev + 1,
        docs: s.docs.map((d) =>
          d.id === id
            ? {
                ...d,
                status: preview ? 'preview' : 'ready',
                width: img.width,
                height: img.height,
                linearSource,
                kind: img.kind,
                meta: img.meta,
                previewOnly: !preview && !!img.previewOnly,
                progress: preview ? d.progress : null,
                error: null,
              }
            : d,
        ),
      }))
      if (preview) return
      // RAW 는 「원본」 칸이 RAW 처음 값이다. 손대지 않은 문서는 그 값으로 시작한다
      const opened = findDoc(id)
      const base = baseParams(opened)
      if (opened && base !== DEFAULTS && paramsEqual(opened.history[0].params, DEFAULTS)) {
        const history = [{ ...opened.history[0], params: base }, ...opened.history.slice(1)]
        const pristine = opened.history.length === 1 && !opened.dirty && paramsEqual(opened.params, DEFAULTS)
        patchDoc(id, pristine ? { params: base, history } : { history })
      }
      if (img.previewOnly) get().toast(t('RAW 원본을 풀지 못해 카메라가 넣어 둔 미리보기로 열었어요. 보정 여유가 작아요.', 'Could not decode the RAW data, so the embedded preview is shown. Editing latitude is limited.'), 'info')
      setTimeout(() => runAnalysis(id, img.whiteLevel), 0)
      const shownDoc = findDoc(id)
      if (shownDoc && shownDoc.historyIndex > 0) scheduleThumb(id)
    }

    const failDoc = (id: string, err: unknown): void => {
      console.warn('[열기] 실패', err)
      patchDoc(id, { status: 'error', progress: null, error: OPEN_ERRORS[errorCode(err)] ?? OPEN_ERRORS.failed })
    }

    const loadDoc = async (id: string): Promise<void> => {
      const d = findDoc(id)
      if (!d || !runtime.renderer) return
      abortLoading(id)
      const cached = recallDecoded(id)
      if (cached) {
        try {
          showImage(id, cached, false)
        } catch (err) {
          failDoc(id, err)
        }
        return
      }
      if (runtime.loading?.id === id) return
      const ac = new AbortController()
      runtime.loading = { id, ac }
      patchDoc(id, { status: 'loading', progress: { stage: 'read' }, error: null })
      const decode = (half: boolean): Promise<DecodedImage> =>
        decoder.decode(d.file, {
          half,
          // 텍스처 한계를 넘는 그림은 워커에서 줄여 받는다(화면 스레드에서 줄이면 멈춘다)
          maxEdge: runtime.renderer?.caps.maxTextureSize ?? 0,
          signal: ac.signal,
          onProgress: (progress) => {
            if (!ac.signal.aborted) patchDoc(id, { progress })
          },
          onPreview: (pv) => {
            if (ac.signal.aborted || get().currentId !== id) return
            try {
              showImage(id, pv, true)
            } catch (err) {
              console.warn('[미리보기] 실패', err)
            }
          },
        })
      try {
        let img: DecodedImage
        try {
          img = await decode(false)
        } catch (err) {
          // 메모리가 모자라면 반 크기로 한 번 더
          if (ac.signal.aborted || errorCode(err) !== 'memory') throw err
          img = await decode(true)
          get().toast(t('메모리가 모자라 반 크기로 열었어요.', 'Opened at half size because memory was short.'), 'info')
        }
        if (ac.signal.aborted) return
        if (runtime.loading?.ac === ac) runtime.loading = null
        rememberDecoded(id, img)
        showImage(id, img, false)
      } catch (err) {
        if (runtime.loading?.ac === ac) runtime.loading = null
        if (ac.signal.aborted) {
          const cur = findDoc(id)
          if (cur && cur.status === 'loading') patchDoc(id, { status: 'queued', progress: null })
          return
        }
        failDoc(id, err)
      }
    }

    const makeThumbs = async (docs: Doc[]): Promise<void> => {
      for (const d of docs) {
        if (!findDoc(d.id)) continue
        try {
          const bmp = await decoder.thumbnail(d.file, THUMB_EDGE)
          const url = await bitmapToUrl(bmp)
          const now = findDoc(d.id)
          // 그 사이 편집한 모습으로 다시 그렸으면 그대로 둔다
          if (now && !now.thumb) patchDoc(d.id, { thumb: url })
          else URL.revokeObjectURL(url)
        } catch (err) {
          // 작은 그림이 없어도 이름으로 보인다
          console.warn('[작은 그림] 실패', d.name, err)
        }
      }
    }

    const applyTo = (d: Doc, params: EditParams, label: LocalText, extra: Partial<Doc> = {}): void => {
      const next = { ...d, params, ...extra }
      patchDoc(d.id, { params, ...extra, dirty: false, ...pushHistory(d, { label, params, auto: next.auto, disabled: next.disabled }) })
      scheduleSave(d.id)
    }

    return {
      docs: [],
      currentId: null,
      selection: [],
      shownId: null,
      imageRev: 0,
      rendererReady: false,
      rendererError: null,
      tool: 'none',
      tab: 'auto',
      flags: { ...DEFAULT_FLAGS },
      activeMaskId: null,
      view: { fit: true, scale: 1, cx: 0.5, cy: 0.5 },
      box: { width: 1, height: 1, dpr: 1 },
      histogram: null,
      luts: [],
      clipboard: null,
      presets: [],
      toasts: [],
      dialog: null,
      collapsed: prefs.collapsed ?? {},

      current: () => findDoc(),

      openFiles: async (input) => {
        const files = [...input]
        const ok = files.filter((f) => decoder.isSupported(f))
        const skipped = files.length - ok.length
        if (skipped > 0)
          get().toast(
            ok.length === 0 && files.length === 1
              ? t(`${files[0].name} 은(는) 열 수 없는 형식이에요.`, `${files[0].name} is not a supported format.`)
              : t(`열 수 없는 형식 ${skipped}개는 건너뛰었어요.`, `Skipped ${skipped} unsupported file(s).`),
            'error',
          )
        if (ok.length === 0) return
        const byKey = new Map(get().docs.map((d) => [d.key, d.id]))
        const fresh: Doc[] = []
        let firstId: string | null = null
        for (const f of ok) {
          const dup = byKey.get(keyOf(f))
          if (dup) {
            firstId ??= dup
            continue
          }
          const d = newDoc(f)
          byKey.set(d.key, d.id)
          fresh.push(d)
          firstId ??= d.id
        }
        // 저장본 잇기
        await recoverEdits()
        await Promise.all(
          fresh.map(async (d) => {
            const saved = await idbGet<SavedEdit>('edits', d.key)
            if (!saved) return
            const params = sanitizeParams(saved.params)
            const disabled = Array.isArray(saved.disabled) ? saved.disabled.filter((x): x is string => typeof x === 'string') : []
            d.params = params
            d.auto = saved.auto && typeof saved.auto === 'object' ? { ...noAuto(), ...saved.auto } : noAuto()
            d.disabled = disabled
            d.history.push({ label: L_RESUMED, params, auto: d.auto, disabled })
            d.historyIndex = 1
          }),
        )
        // 저장본을 읽는 사이 같은 파일이 또 열렸으면 먼저 열린 문서로
        const opened = new Map(get().docs.map((d) => [d.key, d.id]))
        const added = fresh.filter((d) => !opened.has(d.key))
        const twin = fresh.find((d) => d.id === firstId && opened.has(d.key))
        if (twin) firstId = opened.get(twin.key) ?? firstId
        const wasEmpty = get().docs.length === 0
        set((s) => ({ docs: [...s.docs, ...added], ...(wasEmpty ? { tab: 'auto' as PanelTab, tool: 'none' as Tool } : {}) }))
        if (firstId) get().selectDoc(firstId)
        void makeThumbs(added)
      },

      selectDoc: (id) => {
        const s = get()
        const d = findDoc(id)
        if (!d) return
        if (s.currentId === id && (s.shownId === id || d.status === 'loading' || d.status === 'error')) return
        const prev = findDoc()
        if (prev?.dirty) get().commit()
        set((st) => ({
          currentId: id,
          view: { fit: true, scale: 1, cx: 0.5, cy: 0.5 },
          activeMaskId: null,
          histogram: null,
          flags: { ...st.flags, before: false, maskOverlay: null },
          tool: st.tool === 'wbpick' ? 'none' : st.tool,
        }))
        void loadDoc(id)
      },

      stepDoc: (dir) => {
        const s = get()
        const i = s.docs.findIndex((d) => d.id === s.currentId)
        const next = s.docs[i + dir]
        if (i >= 0 && next) get().selectDoc(next.id)
      },

      closeDoc: (id) => {
        const s = get()
        const i = s.docs.findIndex((d) => d.id === id)
        if (i < 0) return
        const d = s.docs[i]
        if (d.dirty) get().commit(undefined, id)
        // 문서가 사라지면 미뤄 둔 저장도 못 한다 → 닫기 전에
        saveNow(id)
        if (runtime.loading?.id === id) abortLoading()
        forgetDecoded(id)
        if (d.thumb) URL.revokeObjectURL(d.thumb)
        const docs = s.docs.filter((x) => x.id !== id)
        const wasCurrent = s.currentId === id
        set({
          docs,
          selection: s.selection.filter((x) => x !== id),
          ...(wasCurrent ? { currentId: null, histogram: null, activeMaskId: null } : {}),
          ...(s.shownId === id ? { shownId: null } : {}),
          ...(docs.length === 0 ? { tool: 'none' as Tool, tab: 'auto' as PanelTab, flags: { ...DEFAULT_FLAGS } } : {}),
        })
        if (wasCurrent && docs.length > 0) get().selectDoc(docs[Math.min(i, docs.length - 1)].id)
      },

      retryDoc: (id) => {
        const d = findDoc(id)
        if (!d) return
        patchDoc(id, { status: 'queued', error: null })
        if (get().currentId === id) void loadDoc(id)
      },

      showDoc: (id) =>
        new Promise<boolean>((resolve) => {
          get().selectDoc(id)
          const settle = (): boolean => {
            const s = get()
            const d = findDoc(id)
            if (!d || d.status === 'error' || s.currentId !== id || s.rendererError) {
              resolve(false)
              return true
            }
            if (s.shownId === id && d.status === 'ready') {
              resolve(true)
              return true
            }
            return false
          }
          if (settle()) return
          const stop = useEditor.subscribe(() => {
            if (settle()) stop()
          })
        }),

      toggleSelect: (id) => {
        set((s) => ({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] }))
      },

      clearSelection: () => set({ selection: [] }),

      // ───────── 편집 ─────────

      update: (fn, docId) => {
        const d = findDoc(docId)
        if (!d) return
        const params = fn(d.params)
        if (params === d.params) return
        patchDoc(d.id, { params, dirty: true })
      },

      commit: (label, docId) => {
        const d = findDoc(docId)
        if (!d) return false
        const head = d.history[d.historyIndex]
        if (paramsEqual(head.params, d.params) && same(head.auto, d.auto) && same(head.disabled, d.disabled)) {
          if (d.dirty) patchDoc(d.id, { dirty: false })
          return false
        }
        patchDoc(d.id, { dirty: false, ...pushHistory(d, { label: toLabel(label, L_EDIT), params: d.params, auto: d.auto, disabled: d.disabled }) })
        scheduleSave(d.id)
        return true
      },

      setValue: (path, value, opts) => {
        get().update((p) => (Object.is(getAt(p, path), value) ? p : setAt(p, path, value)))
        if (opts?.commit) get().commit(opts.label)
      },

      setParams: (next, opts) => {
        get().update(() => next)
        if (opts?.commit) get().commit(opts.label)
      },

      applyTone: (patch, opts) => {
        get().update((p) => applyPatch(p, patch))
        if (opts?.commit) get().commit(opts.label)
      },

      undo: () => {
        let d = findDoc()
        if (!d) return
        if (d.dirty) {
          get().commit()
          d = findDoc()
          if (!d) return
        }
        if (d.historyIndex > 0) goTo(d, d.historyIndex - 1)
      },

      redo: () => {
        const d = findDoc()
        if (d && !d.dirty && d.historyIndex < d.history.length - 1) goTo(d, d.historyIndex + 1)
      },

      canUndo: () => {
        const d = findDoc()
        return !!d && (d.historyIndex > 0 || d.dirty)
      },

      canRedo: () => {
        const d = findDoc()
        return !!d && !d.dirty && d.historyIndex < d.history.length - 1
      },

      jumpTo: (index) => {
        let d = findDoc()
        if (!d) return
        if (d.dirty) {
          get().commit()
          d = findDoc()
        }
        if (d && index >= 0 && index < d.history.length && index !== d.historyIndex) goTo(d, index)
      },

      resetAll: () => {
        const d = findDoc()
        if (!d) return
        patchDoc(d.id, { params: structuredClone(baseParams(d)), auto: noAuto(), disabled: [], dirty: true })
        set((s) => ({ activeMaskId: null, flags: { ...s.flags, maskOverlay: null } }))
        get().commit(L_RESET)
      },

      resetPaths: (paths, label) => {
        const base = baseParams(findDoc())
        get().update((p) => paths.reduce((acc, path) => (same(getAt(acc, path), getAt(base, path)) ? acc : setAt(acc, path, structuredClone(getAt(base, path)))), p))
        get().commit(label ?? L_RESET)
      },

      isChanged: (paths) => {
        const d = findDoc()
        const base = baseParams(d)
        return !!d && paths.some((path) => !same(getAt(d.params, path), getAt(base, path)))
      },

      setEnabled: (paths, on) => {
        const d = findDoc()
        if (!d) return
        const rest = d.disabled.filter((x) => !paths.includes(x))
        const disabled = on ? rest : [...rest, ...paths]
        if (same(disabled, d.disabled)) return
        patchDoc(d.id, { disabled, dirty: true })
        get().commit(on ? L('구역 켜기', 'Enable section') : L('구역 끄기', 'Disable section'))
      },

      isEnabled: (paths) => {
        const d = findDoc()
        return !d || !paths.some((x) => d.disabled.includes(x))
      },

      // ───────── 자동 · 필터 ─────────

      applyAuto: (concept, strength, opts) => {
        const d = findDoc()
        if (!d) return false
        if (concept && !d.stats) {
          get().toast(t('사진을 아직 읽는 중이에요. 잠시 뒤에 다시 눌러 주세요.', 'Still reading the photo. Try again in a moment.'), 'info')
          return false
        }
        const amount = strength ?? d.auto.strength
        // 앞서 자동이 바꾼 값부터 되돌린다
        let base = d.params
        for (const [path, value] of Object.entries(d.auto.before)) base = setAt(base, path, value)
        let params = base
        let before: Record<string, unknown> = {}
        if (concept && d.stats) {
          const patch = autoAdjust(d.stats, concept, { strength: amount, meta: d.meta ?? undefined, linearSource: d.linearSource })
          before = Object.fromEntries(leafPaths(patch).map(([path]) => [path, structuredClone(getAt(base, path))]))
          params = applyPatch(base, patch)
        }
        patchDoc(d.id, { params, auto: { concept, strength: amount, before }, dirty: true })
        if (opts?.commit ?? true) get().commit(opts?.label ?? L_AUTO)
        return true
      },

      setLook: (id, strength, opts) => {
        get().update((p) => ({ ...p, look: { id, strength: strength ?? p.look.strength } }))
        if (opts?.commit ?? true) get().commit(opts?.label ?? L_LOOK)
      },

      // ───────── 도구 ─────────

      setTab: (tab) => {
        if (tab !== 'crop' && tab !== 'mask') lastPlainTab = tab
        set({ tab })
        get().setTool(tab === 'crop' ? 'crop' : tab === 'mask' ? 'mask' : 'none')
      },

      setTool: (tool) => {
        const s = get()
        const prev = s.tool
        if (prev === tool) return
        if (prev === 'crop') get().commit(L_CROP)
        const refit = prev === 'crop' || tool === 'crop'
        let tab = get().tab
        if (tool === 'crop' || tool === 'mask') tab = tool
        else if (tool === 'none' && (tab === 'crop' || tab === 'mask')) tab = lastPlainTab
        set((st) => ({
          tool,
          tab,
          view: refit ? { ...st.view, fit: true } : st.view,
          flags: { ...st.flags, maskOverlay: tool === 'mask' ? st.flags.maskOverlay : null },
        }))
      },

      setFlags: (f) => set((s) => ({ flags: { ...s.flags, ...f } })),

      toggleFlag: (name) => {
        set((s) => ({
          flags:
            name === 'split'
              ? { ...s.flags, split: s.flags.split === null ? 0.5 : null, before: false }
              : name === 'before'
                ? { ...s.flags, before: !s.flags.before, split: null }
                : { ...s.flags, clipWarn: !s.flags.clipWarn },
        }))
      },

      setActiveMask: (id) => {
        // 범위 표시가 켜져 있으면 고른 것을 따라간다
        set((s) => ({ activeMaskId: id, flags: { ...s.flags, maskOverlay: s.flags.maskOverlay === null ? null : id } }))
      },

      addMask: (type, init) => {
        const d = findDoc()
        if (!d) return null
        if (d.params.masks.length >= MAX_MASKS) {
          get().toast(t(`부분 보정은 ${MAX_MASKS}개까지 쓸 수 있어요.`, `You can use up to ${MAX_MASKS} masks.`), 'info')
          return null
        }
        const id = uid()
        get().update((p) => ({ ...p, masks: [...p.masks, { ...defaultMask(type, id), ...init, id, type }] }))
        get().commit(L_MASK_ADD)
        get().setActiveMask(id)
        return id
      },

      updateMask: (id, patch, opts) => {
        get().update((p) => {
          if (!p.masks.some((m) => m.id === id)) return p
          return { ...p, masks: p.masks.map((m) => (m.id === id ? { ...m, ...patch, id: m.id, adj: { ...m.adj, ...patch.adj } } : m)) }
        })
        if (opts?.commit) get().commit(opts.label)
      },

      removeMask: (id) => {
        get().update((p) => (p.masks.some((m) => m.id === id) ? { ...p, masks: p.masks.filter((m) => m.id !== id) } : p))
        get().commit(L_MASK_DEL)
        if (get().activeMaskId === id) get().setActiveMask(null)
      },

      // ───────── 기하 ─────────

      rotate90: (dir) => {
        get().update((p) => ({ ...p, ...rotateView(p.geometry, p.masks, dir), redact: turnRedact(p.redact, dir) }))
        get().commit(L_ROTATE)
        set((s) => ({ view: { ...s.view, fit: true } }))
      },

      flip: (axis) => {
        get().update((p) => ({ ...p, ...flipView(p.geometry, p.masks, axis), redact: flipRedact(p.redact, axis) }))
        get().commit(L_FLIP)
      },

      displayGeometry: () => {
        const d = findDoc()
        const g = d ? d.params.geometry : DEFAULTS.geometry
        if (!d || get().tool !== 'crop' || d.width === 0) return g
        const o = orientedSize(g, d.width, d.height)
        return { ...g, crop: rotatedBounds(o.width, o.height, g) }
      },

      // ───────── 그리기 ─────────

      getRenderer: () => runtime.renderer,

      renderParams: (docId) => {
        const p = get().exportParams(docId)
        const d = findDoc(docId)
        if (!d || d.id !== get().currentId) return p
        const geometry = get().displayGeometry()
        return geometry === p.geometry ? p : { ...p, geometry }
      },

      exportParams: (docId) => {
        const d = findDoc(docId)
        if (!d) return DEFAULTS
        const p = effectiveParams(d)
        // 지운 LUT 는 없는 것으로
        const lutGone = !!p.lut.id && !get().luts.some((l) => l.id === p.lut.id)
        // 그림 밖 틀(다른 비율 사진에서 온 설정 · 저장본) 안전망
        const geometry = fitGeometry(p.geometry, d.width, d.height)
        if (!lutGone && geometry === p.geometry) return p
        const key = lutGone ? null : p
        const hit = key ? safeParams.get(key) : undefined
        if (hit && hit.geometry === geometry) return hit
        const out = { ...p, geometry, lut: lutGone ? { ...p.lut, id: null } : p.lut }
        if (key) safeParams.set(key, out)
        return out
      },

      resolved: (docId) => {
        const d = findDoc(docId)
        return resolveParams(get().renderParams(docId), { linearSource: d ? d.linearSource : false })
      },

      outSize: () => {
        const d = findDoc()
        if (!d || d.width === 0) return { width: 1, height: 1 }
        return outputSize(get().displayGeometry(), d.width, d.height)
      },

      viewPad: () => {
        const s = get()
        return s.tool === 'crop' ? PAD_CROP : s.box.width < NARROW_BOX ? PAD_NARROW : PAD_WIDE
      },

      viewTransform: () => {
        const s = get()
        return toTransform(s.view, s.box, s.outSize(), s.viewPad())
      },

      setBox: (box) => {
        const b = get().box
        if (b.width === box.width && b.height === box.height && b.dpr === box.dpr) return
        set({ box })
      },

      setView: (v) => set((s) => ({ view: { ...s.view, ...v } })),

      fitView: () => set((s) => ({ view: { ...s.view, fit: true } })),

      zoomTo: (scale, anchor) => {
        const s = get()
        set({ view: zoomAt(s.viewTransform(), s.box, s.outSize(), s.viewPad(), scale, anchor) })
      },

      zoomBy: (factor, anchor) => {
        const s = get()
        const vt = s.viewTransform()
        // 100% 를 지나칠 때는 100% 에 잠깐 걸리게
        let next = vt.scale * factor
        if ((vt.scale < 1 - SCALE_EPS && next > 1) || (vt.scale > 1 + SCALE_EPS && next < 1)) next = 1
        set({ view: zoomAt(vt, s.box, s.outSize(), s.viewPad(), next, anchor) })
      },

      panBy: (dx, dy) => {
        const s = get()
        if (s.view.fit) return
        const vt = s.viewTransform()
        const out = s.outSize()
        const moved: ViewTransform = {
          ...vt,
          cx: vt.cx - (dx * s.box.dpr) / (out.width * vt.scale),
          cy: vt.cy - (dy * s.box.dpr) / (out.height * vt.scale),
        }
        set({ view: zoomAt(moved, s.box, out, s.viewPad(), vt.scale) })
      },

      setHistogram: (histogram) => set({ histogram }),

      attachRenderer: (r, error) => {
        runtime.renderer = r
        set({ rendererReady: !!r, rendererError: r ? null : (error ?? null), shownId: null })
        const id = get().currentId
        if (r && id) void loadDoc(id)
      },

      // ───────── LUT ─────────

      addLut: (lut) => {
        set((s) => ({ luts: [...s.luts.filter((l) => l.id !== lut.id), lut] }))
        void idbPut('luts', lut.id, lut)
      },

      addLutFile: async (file) => {
        try {
          const lut = parseCube(await file.text(), file.name.replace(/\.cube$/i, ''))
          get().addLut(lut)
          return lut
        } catch (err) {
          console.warn('[LUT] 읽기 실패', err)
          get().toast(err instanceof CubeError ? `${file.name} — ${t(err.text.ko, err.text.en)}` : t(`${file.name} 을(를) 읽지 못했어요. .cube 3D LUT 파일인지 확인해 주세요.`, `Could not read ${file.name}. Make sure it is a .cube 3D LUT file.`), 'error')
          return null
        }
      },

      removeLut: (id) => {
        set((s) => ({ luts: s.luts.filter((l) => l.id !== id) }))
        void idbDelete('luts', id)
      },

      // ───────── 설정 복사 ─────────

      copySettings: () => {
        const d = findDoc()
        if (!d) return
        set({ clipboard: { params: structuredClone(d.params), disabled: [...d.disabled], from: d.name } })
        get().toast(t('설정을 복사했어요.', 'Settings copied.'), 'ok')
      },

      pasteSettings: (scope) => {
        const d = findDoc()
        const clip = get().clipboard
        if (!d) return
        if (!clip) {
          get().toast(t('복사한 설정이 없어요.', 'No copied settings.'), 'info')
          return
        }
        applyTo(d, mergeSettings(d.params, clip.params, scope, d), L_PASTE, { auto: noAuto(), disabled: [...clip.disabled] })
        get().toast(t('설정을 붙여 넣었어요.', 'Settings pasted.'), 'ok', { label: t('되돌리기', 'Undo'), run: () => get().undo() })
      },

      syncTo: (docIds, scope) => {
        const src = findDoc()
        if (!src) return
        if (src.dirty) get().commit()
        let count = 0
        for (const id of docIds) {
          const target = findDoc(id)
          const from = findDoc()
          if (!target || !from || target.id === from.id) continue
          applyTo(target, mergeSettings(target.params, from.params, scope, target), L_SYNC, { auto: noAuto(), disabled: [...from.disabled] })
          count++
        }
        if (count > 0) get().toast(t(`사진 ${count}장에 지금 설정을 넣었어요.`, `Applied these settings to ${count} photo(s).`), 'ok')
      },

      // ───────── 프리셋 ─────────

      savePreset: (name, scope) => {
        const d = findDoc()
        const clean = name.trim()
        if (!d || !clean) return null
        const preset: UserPreset = {
          id: uid(),
          name: clean,
          params: structuredClone(effectiveParams(d)),
          scope: { geometry: !!scope?.geometry, masks: !!scope?.masks },
          createdAt: Date.now(),
        }
        set((s) => ({ presets: [...s.presets, preset] }))
        void idbPut('presets', preset.id, preset)
        return preset
      },

      applyPreset: (id) => {
        const d = findDoc()
        const preset = get().presets.find((x) => x.id === id)
        if (!d || !preset) return
        applyTo(d, mergeSettings(d.params, sanitizeParams(preset.params), preset.scope, d), { ko: preset.name, en: preset.name }, { auto: noAuto(), disabled: [] })
      },

      renamePreset: (id, name) => {
        const clean = name.trim()
        if (!clean) return
        set((s) => ({ presets: s.presets.map((x) => (x.id === id ? { ...x, name: clean } : x)) }))
        const preset = get().presets.find((x) => x.id === id)
        if (preset) void idbPut('presets', id, preset)
      },

      deletePreset: (id) => {
        set((s) => ({ presets: s.presets.filter((x) => x.id !== id) }))
        void idbDelete('presets', id)
      },

      // ───────── 화면 ─────────

      toast: (text, kind = 'info', action) => {
        const id = ++toastSeq
        set((s) => ({ toasts: [...s.toasts.filter((x) => x.text !== text).slice(-3), { id, kind, text, action }] }))
        return id
      },

      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),

      openDialog: (dialog) => set({ dialog }),

      closeDialog: () => set({ dialog: null }),

      setCollapsed: (key, collapsed) => {
        set((s) => ({ collapsed: { ...s.collapsed, [key]: collapsed } }))
        savePrefs({ collapsed: get().collapsed })
      },
    }
  }),
)

async function canvasToUrl(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  if (!blob) throw new Error('작은 그림 만들기 실패')
  return URL.createObjectURL(blob)
}

function canvas2d(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2d 캔버스 없음')
  return { canvas, ctx }
}

function bitmapToUrl(bmp: ImageBitmap): Promise<string> {
  const { canvas, ctx } = canvas2d(bmp.width, bmp.height)
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return canvasToUrl(canvas)
}

function imageDataToUrl(data: ImageData): Promise<string> {
  const { canvas, ctx } = canvas2d(data.width, data.height)
  ctx.putImageData(data, 0, 0)
  return canvasToUrl(canvas)
}

let booted = false

/** 저장해 둔 LUT · 프리셋 불러오기(앱 시작 때 한 번) */
export async function bootEditor(): Promise<void> {
  if (booted) return
  booted = true
  const [luts, presets] = await Promise.all([idbAll<Lut3D>('luts'), idbAll<UserPreset>('presets')])
  useEditor.setState((s) => ({
    luts: [...luts.filter((l) => l && l.data instanceof Float32Array && !s.luts.some((x) => x.id === l.id)), ...s.luts],
    presets: [...presets.filter((p) => p && typeof p.id === 'string' && !s.presets.some((x) => x.id === p.id)).sort((a, b) => a.createdAt - b.createdAt), ...s.presets],
  }))
}

/** 끄는 중이던 값까지 기록하고 미뤄 둔 저장을 모두 지금 한다 — 화면이 사라질 때(탭 닫기 · 앱 내리기) */
export function flushSaves(): void {
  for (const d of useEditor.getState().docs) if (d.dirty) useEditor.getState().commit(undefined, d.id)
  for (const id of [...saveTimers.keys()]) saveNow(id, true)
}

/** 훅 밖에서 스토어 쓰기: editor().setValue(…) */
export const editor = (): EditorState => useEditor.getState()
