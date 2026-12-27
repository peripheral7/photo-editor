// 내보내기 창: 형식 · 품질 · 크기 네 방식 · 자주 쓰는 값 · 파일 이름 · EXIF · 위치 정보 빼기 · 여러 장. 계산 · 저장은 src/export
//
// props: { open: boolean; onClose: () => void }   — App 이 editor().dialog === 'export' 일 때 연다(Ctrl+E · 위 띠 단추)
// 그리기 editor().exportParams(id) → resolveParams → renderer.renderFull (src/export/render.ts)
// 저장   이전 값 · 자주 쓰는 값 = localStorage(src/export/settings.ts)
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { outputSize } from '../../core/geometry'
import {
  DEFAULT_SETTINGS,
  EDGE_MAX,
  FORMATS,
  MP_MAX,
  MP_MIN,
  PERCENT_MAX,
  PERCENT_MAX_UP,
  PERCENT_MIN,
  QUALITY_MAX,
  QUALITY_MIN,
  SUFFIX_MAX,
  applyFavorite,
  canPickDirectory,
  cleanSuffix,
  estimateDraft,
  exifFor,
  exportName,
  hasExifFields,
  hasGps,
  isAbort,
  loadExportStore,
  makeFavorite,
  matchesFavorite,
  megapixels,
  pickDirectory,
  planSize,
  renderDraft,
  dropRenderCache,
  restoreSeeds,
  runExport,
  sanitizeSettings,
  saveExportStore,
  seedsMissing,
  supportedFormats,
  type AbsKind,
  type Draft,
  type ExportFormat,
  type ExportProgress,
  type ExportResult,
  type ExportSettings,
  type Favorite,
  type FixedFit,
  type SizeMode,
  type SizePlan,
} from '../../export'
import { editor, runtime, useDoc, useEditor, useImageReady, type Doc } from '../../state'
import '../../styles/export.css'
import { fmtNum, t, tx } from '../i18n'
import { Button, Dialog, Icon, Slider, Tabs } from '../kit'
import { Check, Notice, useNotice } from './formBits'

const DRAFT_DELAY = 220
const ENCODE_DELAY = 120
const SAVE_DELAY = 300
const QUICK_PERCENT = [100, 75, 50, 25]
const QUICK_FIXED: [number, number][] = [
  [1080, 1350],
  [1080, 1080],
  [1920, 1080],
  [3840, 2160],
]
const PAD_COLORS = ['#ffffff', '#000000']

type Target = 'current' | 'selected' | 'all'

const newId = (): string => `u:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/** 1.2 MB · 340 KB */
function fmtBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${fmtNum(bytes / (1024 * 1024), bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  return `${fmtNum(Math.max(1, bytes / 1024), 0)} KB`
}

const fmtSize = (w: number, h: number): string => `${w} × ${h}`

/** 설정을 한 줄로: '1080×1350 JPEG 90' */
function describe(s: ExportSettings): string {
  const f = FORMATS[s.format]
  const fmt = f.lossy ? `${f.label} ${s.quality}` : f.label
  const edge = { long: t('긴 변', 'Long edge'), short: t('짧은 변', 'Short edge'), width: t('가로', 'Width'), height: t('세로', 'Height'), mp: '' }[s.absKind]
  const size =
    s.sizeMode === 'original'
      ? t('원본 크기', 'Original size')
      : s.sizeMode === 'percent'
        ? `${s.percent}%`
        : s.sizeMode === 'fixed'
          ? `${s.fixedW}×${s.fixedH}`
          : s.absKind === 'mp'
            ? `${s.megapixels} MP`
            : `${edge} ${s.absPixels}`
  return `${size} ${fmt}`
}

interface NumFieldProps {
  label: string
  value: number
  min: number
  max: number
  digits?: number
  unit?: string
  onChange: (v: number) => void
}

/** 숫자 칸: 치는 동안 바로 반영(범위 안일 때), 벗어나면 범위 안으로 */
function NumField({ label, value, min, max, digits = 0, unit, onChange }: NumFieldProps) {
  const [text, setText] = useState<string | null>(null)
  const k = 10 ** digits
  const parse = (s: string): number | null => {
    const n = Number(s.replace(',', '.').trim())
    if (s.trim() === '' || !Number.isFinite(n)) return null
    return Math.round(n * k) / k
  }
  const clamp = (n: number): number => Math.min(max, Math.max(min, n))
  const accept = (): void => {
    if (text === null) return
    const n = parse(text)
    setText(null)
    if (n !== null && clamp(n) !== value) onChange(clamp(n))
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      accept()
      e.currentTarget.select()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      setText(null)
      const step = (e.shiftKey ? 10 : 1) / k
      onChange(clamp(Math.round((value + (e.key === 'ArrowUp' ? step : -step)) * k) / k))
    }
  }
  return (
    <span className="xf-num">
      <input
        className="field num"
        type="text"
        inputMode={digits > 0 ? 'decimal' : 'numeric'}
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        value={text ?? String(value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const s = e.currentTarget.value
          setText(s)
          const n = parse(s)
          if (n !== null && n >= min && n <= max && n !== value) onChange(n)
        }}
        onBlur={accept}
        onKeyDown={onKey}
      />
      {unit && <span className="xf-unit">{unit}</span>}
    </span>
  )
}

interface DraftState {
  /** 미리보기 주소(blob:) */
  url: string | null
  bytes: number | null
  exact: boolean
  pending: boolean
  failed: boolean
}

/** 미리보기 + 예상 용량. 크기 설정이 바뀌면 다시 그리고, 형식 · 품질만 바뀌면 다시 인코딩만 한다 */
function useDraft(doc: Doc | null, ready: boolean, settings: ExportSettings, paused: boolean, exifBytes: number): DraftState {
  const imageRev = useEditor((s) => s.imageRev)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [state, setState] = useState<DraftState>({ url: null, bytes: null, exact: false, pending: true, failed: false })
  const urlRef = useRef<string | null>(null)
  const live = useRef(settings)
  live.current = settings
  const { sizeMode, percent, absKind, absPixels, megapixels: mp, fixedW, fixedH, fit, padColor, upscale, format, quality } = settings
  const docId = doc?.id ?? null
  const params = doc?.params
  const disabled = doc?.disabled
  const usable = ready && !!doc && doc.status === 'ready' && doc.width > 0

  // 형식 · 품질은 다시 그리지 않는다 → 크기 값만 본다
  useEffect(() => {
    if (!usable || paused || !docId) return
    const ac = new AbortController()
    setState((s) => ({ ...s, pending: true, failed: false }))
    const timer = setTimeout(() => {
      const s = editor()
      const d = s.docs.find((x) => x.id === docId)
      const r = s.getRenderer()
      if (!d || !r || !r.hasImage() || s.shownId !== docId) return
      renderDraft(r, s.exportParams(docId), { width: d.width, height: d.height, linearSource: d.linearSource }, live.current, ac.signal, `${docId}:${s.imageRev}`).then(
        (next) => {
          if (!ac.signal.aborted) setDraft(next)
        },
        (err: unknown) => {
          if (ac.signal.aborted || isAbort(err)) return
          console.warn('[내보내기] 미리보기 실패', err)
          setDraft(null)
          setState((st) => ({ ...st, pending: false, failed: true, bytes: null }))
        },
      )
    }, DRAFT_DELAY)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [usable, paused, docId, imageRev, params, disabled, sizeMode, percent, absKind, absPixels, mp, fixedW, fixedH, fit, padColor, upscale])

  // 창을 닫으면 잡아 둔 원본 크기 결과를 놓는다
  useEffect(() => dropRenderCache, [])

  useEffect(() => {
    if (!draft || paused) return
    let alive = true
    setState((s) => ({ ...s, pending: true }))
    const timer = setTimeout(() => {
      estimateDraft(draft, { format, quality }, exifBytes).then(
        (est) => {
          if (!alive) return
          const url = URL.createObjectURL(est.blob)
          if (urlRef.current) URL.revokeObjectURL(urlRef.current)
          urlRef.current = url
          setState({ url, bytes: est.bytes, exact: est.exact, pending: false, failed: false })
        },
        (err: unknown) => {
          if (!alive) return
          console.warn('[내보내기] 용량 재기 실패', err)
          setState((st) => ({ ...st, bytes: null, pending: false, failed: true }))
        },
      )
    }, ENCODE_DELAY)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [draft, format, quality, exifBytes, paused])

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    },
    [],
  )

  return state
}

function ResultView({ result }: { result: ExportResult }) {
  const head = result.cancelled
    ? t(`취소했어요. ${result.saved.length}장은 저장됐어요.`, `Cancelled. ${result.saved.length} photo(s) were saved.`)
    : t(`${result.saved.length}장을 저장했고 ${result.failed.length}장은 못 했어요.`, `Saved ${result.saved.length}, ${result.failed.length} failed.`)
  return (
    <div className="xp-result" role="status">
      <p className="xp-result-head">{head}</p>
      {result.failed.length > 0 && (
        <ul className="xp-result-list">
          {result.failed.map((f) => (
            <li key={f.docId} className="xp-result-item" data-kind="failed">
              <strong>{f.source}</strong>
              <span>{tx(f.reason)}</span>
            </li>
          ))}
        </ul>
      )}
      {result.saved.length > 0 && (
        <ul className="xp-result-list">
          {result.saved.map((f) => (
            <li key={f.docId} className="xp-result-item" data-kind="saved">
              <strong>{f.name}</strong>
              <span className="num">
                {fmtSize(f.width, f.height)} · {fmtBytes(f.bytes)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ExportDialogOpen({ onClose }: { onClose: () => void }) {
  const doc = useDoc()
  const ready = useImageReady()
  const docs = useEditor((s) => s.docs)
  const selection = useEditor((s) => s.selection)
  const stored = useMemo(() => loadExportStore(), [])
  const [settings, setSettings] = useState<ExportSettings>(stored.last)
  const [favorites, setFavorites] = useState<Favorite[]>(stored.favorites)
  const [formats, setFormats] = useState<ExportFormat[]>(['jpeg', 'png'])
  const [target, setTarget] = useState<Target>('current')
  const [toFolder, setToFolder] = useState(true)
  const [naming, setNaming] = useState<string | null>(null)
  const [progress, setProgress] = useState<ExportProgress | null>(null)
  const [result, setResult] = useState<ExportResult | null>(null)
  const [notice, setNotice] = useNotice()
  const abort = useRef<AbortController | null>(null)
  const busy = progress !== null

  const set = (patch: Partial<ExportSettings>): void => setSettings((s) => sanitizeSettings({ ...s, ...patch }, s))

  // 인코딩할 수 있는 형식만 보여 준다
  useEffect(() => {
    let alive = true
    void supportedFormats().then((list) => {
      if (!alive) return
      setFormats(list)
      setSettings((s) => (list.includes(s.format) ? s : { ...s, format: 'jpeg' }))
    })
    return () => {
      alive = false
    }
  }, [])

  // 이전 값 기억
  useEffect(() => {
    const timer = setTimeout(() => saveExportStore({ last: settings }), SAVE_DELAY)
    return () => clearTimeout(timer)
  }, [settings])

  // 창이 닫히면 하던 내보내기는 멈춘다
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      abort.current?.abort()
    }
  }, [])

  const docId = doc?.id ?? null
  const usableDocs = useMemo(() => docs.filter((d) => d.status !== 'error'), [docs])
  const picked = useMemo(() => usableDocs.filter((d) => d.id === docId || selection.includes(d.id)), [usableDocs, selection, docId])
  const hasPicked = picked.length > 1
  const realTarget: Target = target === 'selected' && !hasPicked ? 'current' : target === 'all' && usableDocs.length < 2 ? 'current' : target
  const targets = realTarget === 'all' ? usableDocs : realTarget === 'selected' ? picked : doc ? [doc] : []
  const many = targets.length > 1
  const folderOk = canPickDirectory()

  const out = useMemo(() => (doc && doc.width > 0 ? outputSize(editor().exportParams(doc.id).geometry, doc.width, doc.height) : null), [doc])
  const plan: SizePlan | null = useMemo(() => (out ? planSize(out, settings) : null), [out, settings])
  const info = FORMATS[settings.format]
  // 넣을 촬영 정보가 있는 사진이 하나라도 있는가
  const exifAvail = targets.some((d) => !!runtime.decoded.get(d.id)?.exif || hasExifFields(d.meta))
  const exifOn = settings.format === 'jpeg' && settings.keepExif && exifAvail
  const stripGps = settings.stripGps
  const meta = doc?.meta ?? null
  const planW = plan?.width ?? 0
  const planH = plan?.height ?? 0
  const exifBytes = useMemo(() => {
    if (!exifOn || !docId || planW === 0) return 0
    const body = exifFor({ exif: runtime.decoded.get(docId)?.exif, meta }, { width: planW, height: planH }, { stripGps })
    return body ? body.length + 4 : 0
  }, [exifOn, stripGps, docId, meta, planW, planH])
  // 위치 정보가 그대로 나가는 경우만 알린다
  const gpsLeaks = exifOn && !stripGps && !!docId && hasGps(runtime.decoded.get(docId)?.exif)
  const draft = useDraft(doc, ready, settings, busy || result !== null, exifBytes)

  const start = async (): Promise<void> => {
    if (targets.length === 0 || busy) return
    let dir: FileSystemDirectoryHandle | null = null
    if (many && folderOk && toFolder) {
      try {
        dir = await pickDirectory()
      } catch (err) {
        console.warn('[내보내기] 폴더 고르기 실패', err)
        setNotice({ kind: 'error', text: t('그 폴더는 쓸 수 없어요. 다른 폴더를 고르거나 「폴더를 골라 한꺼번에 저장」을 끄고 내려받아 주세요.', 'That folder cannot be used. Pick another folder, or turn off “Pick a folder” and download instead.') })
        return
      }
      // 고르지 않고 닫음
      if (!dir) return
    }
    saveExportStore({ last: settings })
    setNotice(null)
    const ac = new AbortController()
    abort.current = ac
    setProgress({ index: 0, total: targets.length, name: targets[0].name, stage: 'open', ratio: 0 })
    let res: ExportResult
    try {
      res = await runExport({ docIds: targets.map((d) => d.id), settings, dir, signal: ac.signal, onProgress: setProgress })
    } finally {
      abort.current = null
      setProgress(null)
    }
    if (gone.current) {
      // 창을 닫아 멈춘 경우 — 바깥 알림으로 알린다
      editor().toast(
        res.saved.length > 0 ? t(`내보내기를 멈췄어요. ${res.saved.length}장은 저장됐어요.`, `Export stopped. ${res.saved.length} photo(s) were saved.`) : t('내보내기를 멈췄어요. 저장된 파일은 없어요.', 'Export stopped. No files were saved.'),
        'info',
      )
      return
    }
    if (res.failed.length === 0 && !res.cancelled && res.saved.length > 0) {
      const first = res.saved[0]
      const facts = `${fmtSize(first.width, first.height)} · ${fmtBytes(first.bytes)}`
      editor().toast(
        res.saved.length === 1
          ? t(`${first.name} 을(를) 저장했어요. ${facts}`, `Saved ${first.name}. ${facts}`)
          : res.where === 'folder'
            ? t(`${res.saved.length}장을 고른 폴더에 저장했어요.`, `Saved ${res.saved.length} photos to the folder.`)
            : t(`${res.saved.length}장을 내려받았어요.`, `Downloaded ${res.saved.length} photos.`),
        'ok',
      )
      onClose()
      return
    }
    if (res.cancelled && res.saved.length === 0 && res.failed.length === 0) {
      setNotice({ kind: 'info', text: t('내보내기를 취소했어요. 저장된 파일은 없어요.', 'Export cancelled. No files were saved.') })
      return
    }
    setResult(res)
  }

  const close = (): void => {
    abort.current?.abort()
    onClose()
  }

  // ───────── 자주 쓰는 값 ─────────

  const keepFavorites = (list: Favorite[]): void => {
    setFavorites(list)
    saveExportStore({ favorites: list })
  }

  const saveFavorite = (): void => {
    const fav = makeFavorite(naming?.trim() || describe(settings), settings, newId())
    if (!fav) return
    keepFavorites([...favorites, fav])
    setNaming(null)
  }

  const favName = (f: Favorite): string => (typeof f.name === 'string' ? f.name : tx(f.name))

  // ───────── 그리기 ─────────

  if (result) {
    return (
      <Dialog
        open
        onClose={close}
        title={t('내보내기', 'Export')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResult(null)}>
              {t('설정으로 돌아가기', 'Back to settings')}
            </Button>
            <Button variant="primary" onClick={close}>
              {t('닫기', 'Close')}
            </Button>
          </>
        }
      >
        <ResultView result={result} />
      </Dialog>
    )
  }

  const sizeNote =
    plan?.note === 'noUpscale'
      ? t('원본이 작아서 지정한 크기보다 작게 나와요. 「원본보다 크게도 만들기」를 켜면 지정한 크기가 돼요.', 'The photo is smaller than the size you set, so the file will be smaller. Turn on “Allow enlarging” to get the exact size.')
      : plan?.note === 'capped'
        ? t('너무 커서 저장할 수 있는 가장 큰 크기로 줄였어요.', 'Too large — reduced to the largest size that can be saved.')
        : null
  // 텍스처 한계로 줄여 연 사진
  const shrunk = !!doc && !doc.previewOnly && !!doc.meta && doc.width > 0 && Math.max(doc.meta.width, doc.meta.height) > Math.max(doc.width, doc.height)
  const openNote =
    shrunk && doc?.meta
      ? t(
          `이 기기에서는 원본 ${fmtSize(doc.meta.width, doc.meta.height)} 를 ${fmtSize(doc.width, doc.height)} 로 줄여 열었어요. 「원본 크기」도 이 크기예요.`,
          `On this device the ${fmtSize(doc.meta.width, doc.meta.height)} original was opened at ${fmtSize(doc.width, doc.height)}. “Original size” means this size.`,
        )
      : null
  const fileName = doc ? exportName(doc.name, settings.suffix, info.ext) : ''
  const stageText = (p: ExportProgress): string => {
    const stage = { open: t('여는 중', 'Opening'), render: t('그리는 중', 'Rendering'), encode: t('파일 만드는 중', 'Encoding'), save: t('저장하는 중', 'Saving') }[p.stage]
    return p.total > 1 ? `${p.index + 1} / ${p.total} · ${p.name} · ${stage}` : `${p.name} · ${stage}`
  }

  const targetItems = [
    { id: 'current' as const, label: t('이 사진', 'This photo') },
    ...(hasPicked ? [{ id: 'selected' as const, label: t(`고른 ${picked.length}장`, `${picked.length} selected`) }] : []),
    ...(usableDocs.length > 1 ? [{ id: 'all' as const, label: t(`전부 ${usableDocs.length}장`, `All ${usableDocs.length}`) }] : []),
  ]
  const oneByOne = t('하나씩 내려받아요. 브라우저가 여러 파일 받기를 물으면 허용해 주세요.', 'Photos download one by one. Allow multiple downloads if the browser asks.')

  return (
    <Dialog
      open
      onClose={close}
      title={t('내보내기', 'Export')}
      size="l"
      busy={busy}
      footer={
        <>
          {progress && (
            <div className="xp-run" role="status">
              <span className="xp-run-text">{stageText(progress)}</span>
              <progress className="xp-bar" max={1} value={progress.ratio} aria-label={t('내보내기 진행', 'Export progress')} />
            </div>
          )}
          {!progress && notice && <Notice data={notice} onAction={() => setNotice(null)} />}
          {!progress && !notice && plan && (
            <span className="xp-foot-size num">
              {fmtSize(plan.width, plan.height)} px{draft.bytes !== null && !draft.pending && !draft.failed ? ` · ${draft.exact ? '' : t('약 ', '~')}${fmtBytes(draft.bytes)}` : ''}
            </span>
          )}
          <Button variant="ghost" onClick={busy ? () => abort.current?.abort() : close}>
            {t('취소', 'Cancel')}
          </Button>
          <Button variant="primary" icon="export" disabled={!ready || busy || targets.length === 0 || doc?.status !== 'ready'} onClick={() => void start()}>
            {busy ? `${Math.round((progress?.ratio ?? 0) * 100)}%` : many ? t(`${targets.length}장 내보내기`, `Export ${targets.length} photos`) : t('내보내기', 'Export')}
          </Button>
        </>
      }
    >
      <div className="xp">
        <div className="xp-side">
          <div className="xp-preview" data-pending={draft.pending || undefined}>
            {draft.url && !(busy && draft.pending) ? <img src={draft.url} alt={t('내보낼 모습', 'Export preview')} draggable={false} /> : <span>{draft.failed ? t('미리보기를 그리지 못했어요.', 'Preview unavailable.') : busy ? '' : t('그리는 중…', 'Rendering…')}</span>}
          </div>
          <dl className="xp-facts">
            <dt>{t('크기', 'Size')}</dt>
            <dd className="num" data-strong="">
              {plan ? `${fmtSize(plan.width, plan.height)} px` : '—'}
            </dd>
            <dt>{t('화소', 'Pixels')}</dt>
            <dd className="num">{plan ? `${fmtNum(megapixels(plan.width, plan.height), 1)} MP${plan.scale !== 1 ? ` · ${fmtNum(plan.scale * 100, 0)}%` : ''}` : '—'}</dd>
            <dt>{t('예상 용량', 'Est. file size')}</dt>
            <dd className="num" data-pending={(draft.pending && draft.bytes !== null) || undefined}>
              {draft.failed || (busy && draft.pending) ? '—' : draft.bytes === null ? t('재는 중…', 'Measuring…') : `${draft.exact ? '' : t('약 ', '~')}${fmtBytes(draft.bytes)}`}
            </dd>
            <dt>{t('색 공간', 'Color space')}</dt>
            <dd>sRGB</dd>
            <dt>{t('파일 이름', 'File name')}</dt>
            <dd data-wrap="">{fileName || '—'}</dd>
          </dl>
          {many && <p className="xf-note">{t('미리보기와 숫자는 지금 보는 사진 기준이에요.', 'The preview and numbers are for the photo you are viewing.')}</p>}
        </div>

        <fieldset className="xp-main" disabled={busy}>
          <h2 className="xp-title">{t('자주 쓰는 값', 'Saved settings')}</h2>
          <div className="xp-favs">
            {favorites.map((f) => {
              const name = favName(f)
              return (
                <span key={f.id} className="xp-fav" data-current={matchesFavorite(settings, f) || undefined}>
                  <button type="button" className="xp-fav-pick" title={name} onClick={() => setSettings((s) => applyFavorite(s, f))}>
                    {name}
                  </button>
                  <button type="button" className="xp-fav-del" aria-label={t(`${name} 지우기`, `Delete ${name}`)} onClick={() => keepFavorites(favorites.filter((x) => x.id !== f.id))}>
                    <Icon name="close" />
                  </button>
                </span>
              )
            })}
            {naming === null && (
              <Button size="s" variant="ghost" icon="plus" onClick={() => setNaming('')}>
                {t('지금 설정 저장', 'Save current')}
              </Button>
            )}
            {seedsMissing(favorites) && (
              <Button size="s" variant="ghost" icon="reset" onClick={() => keepFavorites(restoreSeeds(favorites))}>
                {t('처음 목록 되살리기', 'Restore defaults')}
              </Button>
            )}
            {naming !== null && (
              <form
                className="xp-fav-new"
                onSubmit={(e) => {
                  e.preventDefault()
                  saveFavorite()
                }}
              >
                <input
                  className="field"
                  autoFocus
                  value={naming}
                  maxLength={40}
                  placeholder={describe(settings)}
                  aria-label={t('자주 쓰는 값 이름', 'Name for these settings')}
                  onChange={(e) => setNaming(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Escape') return
                    e.preventDefault()
                    e.stopPropagation()
                    setNaming(null)
                  }}
                />
                <Button type="submit">{t('저장', 'Save')}</Button>
                <Button variant="ghost" onClick={() => setNaming(null)}>
                  {t('취소', 'Cancel')}
                </Button>
              </form>
            )}
          </div>

          <h2 className="xp-title">{t('형식', 'Format')}</h2>
          <Tabs variant="pill" label={t('파일 형식', 'File format')} value={settings.format} onChange={(format) => set({ format })} items={formats.map((id) => ({ id, label: FORMATS[id].label }))} />
          {info.lossy ? (
            <Slider label={t('품질', 'Quality')} value={settings.quality} min={QUALITY_MIN} max={QUALITY_MAX} def={DEFAULT_SETTINGS.quality} origin={QUALITY_MIN} onChange={(quality) => set({ quality })} />
          ) : (
            <p className="xf-note">{t('PNG 는 화질 손실 없이 저장해요. 파일이 커요.', 'PNG is lossless, so files are large.')}</p>
          )}

          <h2 className="xp-title">{t('크기', 'Size')}</h2>
          <Tabs<SizeMode>
            variant="pill"
            label={t('크기 정하는 법', 'Size method')}
            value={settings.sizeMode}
            onChange={(sizeMode) => set({ sizeMode })}
            items={[
              { id: 'original', label: t('원본', 'Original') },
              { id: 'percent', label: t('비율', 'Percent') },
              { id: 'absolute', label: t('절댓값', 'Edge') },
              { id: 'fixed', label: t('고정 화소', 'Fixed') },
            ]}
          />

          {settings.sizeMode === 'percent' && (
            <div className="xp-sub">
              <Slider
                label={t('비율', 'Percent')}
                value={settings.percent}
                min={PERCENT_MIN}
                max={settings.upscale ? PERCENT_MAX_UP : PERCENT_MAX}
                def={DEFAULT_SETTINGS.percent}
                origin={PERCENT_MIN}
                format={(v) => `${v}%`}
                onChange={(percent) => set({ percent })}
              />
              <div className="xp-quick">
                {QUICK_PERCENT.map((v) => (
                  <Button key={v} size="s" pressed={settings.percent === v} onClick={() => set({ percent: v })}>
                    {v}%
                  </Button>
                ))}
              </div>
            </div>
          )}

          {settings.sizeMode === 'absolute' && (
            <div className="xp-sub">
              <Tabs<AbsKind>
                variant="pill"
                label={t('맞출 변', 'Edge to set')}
                value={settings.absKind}
                onChange={(absKind) => set({ absKind })}
                items={[
                  { id: 'long', label: t('긴 변', 'Long') },
                  { id: 'short', label: t('짧은 변', 'Short') },
                  { id: 'width', label: t('가로', 'Width') },
                  { id: 'height', label: t('세로', 'Height') },
                  { id: 'mp', label: t('메가픽셀', 'MP') },
                ]}
              />
              {settings.absKind === 'mp' ? (
                <div className="xf-row">
                  <NumField label={t('메가픽셀 상한', 'Megapixel limit')} value={settings.megapixels} min={MP_MIN} max={MP_MAX} digits={1} unit="MP" onChange={(v) => set({ megapixels: v })} />
                  <span className="xf-note">{t('이보다 큰 사진만 줄여요.', 'Only larger photos are reduced.')}</span>
                </div>
              ) : (
                <div className="xf-row">
                  <NumField label={t('화소', 'Pixels')} value={settings.absPixels} min={1} max={EDGE_MAX} unit="px" onChange={(v) => set({ absPixels: v })} />
                  <span className="xf-note">{t('비율은 그대로예요.', 'Proportions are kept.')}</span>
                </div>
              )}
            </div>
          )}

          {settings.sizeMode === 'fixed' && (
            <div className="xp-sub">
              <div className="xf-row">
                <NumField label={t('가로 화소', 'Width in pixels')} value={settings.fixedW} min={1} max={EDGE_MAX} onChange={(v) => set({ fixedW: v })} />
                <span className="xf-unit">×</span>
                <NumField label={t('세로 화소', 'Height in pixels')} value={settings.fixedH} min={1} max={EDGE_MAX} unit="px" onChange={(v) => set({ fixedH: v })} />
                <Button size="s" variant="ghost" icon="sync" aria-label={t('가로 세로 바꾸기', 'Swap width and height')} data-tip={t('가로 세로 바꾸기', 'Swap width and height')} onClick={() => set({ fixedW: settings.fixedH, fixedH: settings.fixedW })} />
              </div>
              <div className="xp-quick">
                {QUICK_FIXED.map(([w, h]) => (
                  <Button key={`${w}x${h}`} size="s" pressed={settings.fixedW === w && settings.fixedH === h} onClick={() => set({ fixedW: w, fixedH: h })}>
                    <span className="num">
                      {w}×{h}
                    </span>
                  </Button>
                ))}
              </div>
              <Tabs<FixedFit>
                variant="pill"
                label={t('비율이 다를 때', 'When proportions differ')}
                value={settings.fit}
                onChange={(fit) => set({ fit })}
                items={[
                  { id: 'cover', label: t('채우기', 'Fill') },
                  { id: 'contain', label: t('안에 맞추기', 'Fit with border') },
                  { id: 'inside', label: t('긴 변만', 'Long edge only') },
                ]}
              />
              <p className="xf-note">
                {settings.fit === 'cover'
                  ? t('틀을 가득 채우고 넘치는 가장자리는 가운데 기준으로 잘라요.', 'Fills the frame and trims the overflow evenly from the center.')
                  : settings.fit === 'contain'
                    ? t('사진을 다 보여 주고 남는 곳은 여백 색으로 채워요.', 'Shows the whole photo and fills the rest with the border color.')
                    : t('자르거나 늘이지 않고 틀 안에 들어가는 가장 큰 크기로 맞춰요. 한 변은 지정한 값보다 작을 수 있어요.', 'No cropping or stretching — scaled to fit inside the frame, so one side may be smaller than set.')}
              </p>
              {settings.fit === 'contain' && (
                <div className="xf-row">
                  <span className="xf-label">{t('여백 색', 'Border')}</span>
                  {PAD_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="xp-swatch"
                      style={{ background: c }}
                      aria-label={c === '#ffffff' ? t('흰색', 'White') : t('검정', 'Black')}
                      aria-pressed={settings.padColor === c}
                      onClick={() => set({ padColor: c })}
                    />
                  ))}
                  <input className="xp-color" type="color" value={settings.padColor} aria-label={t('여백 색 직접 고르기', 'Custom border color')} onChange={(e) => set({ padColor: e.currentTarget.value })} />
                </div>
              )}
            </div>
          )}

          {settings.sizeMode !== 'original' && (
            <Check checked={settings.upscale} onChange={(upscale) => set({ upscale, ...(upscale ? {} : { percent: Math.min(settings.percent, PERCENT_MAX) }) })}>
              {t('원본보다 크게도 만들기', 'Allow enlarging beyond the original')}
            </Check>
          )}
          {sizeNote && (
            <p className="xf-note" data-kind="warn">
              {sizeNote}
            </p>
          )}
          {openNote && (
            <p className="xf-note" data-kind="warn">
              {openNote}
            </p>
          )}

          <h2 className="xp-title">{t('파일', 'File')}</h2>
          <div className="xf-row">
            <label className="xf-label" htmlFor="xp-suffix">
              {t('붙임말', 'Suffix')}
            </label>
            <input
              id="xp-suffix"
              className="field"
              value={settings.suffix}
              maxLength={SUFFIX_MAX}
              placeholder={t('없음', 'None')}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => set({ suffix: cleanSuffix(e.currentTarget.value) })}
            />
          </div>
          <Check checked={exifOn} disabled={settings.format !== 'jpeg' || !exifAvail} onChange={(keepExif) => set({ keepExif })}>
            {settings.format !== 'jpeg'
              ? t('촬영 정보(EXIF)는 JPEG 에만 넣을 수 있어요', 'Shooting info (EXIF) is only available for JPEG')
              : exifAvail
                ? t('촬영 정보(EXIF) 넣기', 'Include shooting info (EXIF)')
                : t('촬영 정보(EXIF)가 없는 사진이에요', 'This photo has no shooting info (EXIF)')}
          </Check>
          <Check checked={stripGps} disabled={!exifOn} onChange={(v) => set({ stripGps: v })}>
            {t('위치 정보 빼기', 'Remove location info')}
          </Check>
          {gpsLeaks && (
            <p className="xf-note" data-kind="warn">
              {t('찍은 곳의 위치가 파일에 들어가요.', 'The file will include where the photo was taken.')}
            </p>
          )}

          {targetItems.length > 1 && (
            <>
              <h2 className="xp-title">{t('내보낼 사진', 'Photos')}</h2>
              <Tabs<Target> variant="pill" label={t('내보낼 사진', 'Photos to export')} value={realTarget} onChange={setTarget} items={targetItems} />
              {many && folderOk && (
                <Check checked={toFolder} onChange={setToFolder}>
                  {t('폴더를 골라 한꺼번에 저장', 'Pick a folder and save them all there')}
                </Check>
              )}
              {many && !(folderOk && toFolder) && <p className="xf-note">{oneByOne}</p>}
            </>
          )}
        </fieldset>
      </div>
    </Dialog>
  )
}

export function ExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  // 열 때마다 저장된 이전 값에서 시작한다
  return open ? <ExportDialogOpen onClose={onClose} /> : null
}
