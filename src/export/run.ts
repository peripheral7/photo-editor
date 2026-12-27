// 내보내기 실행: 문서를 차례로 띄워 그리고 · 인코딩하고 · 저장한다(진행 · 취소 · 실패 까닭)
import type { LocalText } from '../core/types'
import { editor, runtime } from '../state'
import { EncodeError, attachExif, encodeCanvas } from './encode'
import { exifFor } from './exif'
import { exportName, uniqueName } from './name'
import { abortError, isAbort, renderOne } from './render'
import { DOWNLOAD_GAP, downloadBlob, writeToDirectory } from './save'
import { FORMATS, type ExportSettings } from './settings'

export type ExportStage = 'open' | 'render' | 'encode' | 'save'

export interface ExportProgress {
  /** 지금 몇 번째(0부터) */
  index: number
  total: number
  /** 원본 파일 이름 */
  name: string
  stage: ExportStage
  /** 전체 0..1 */
  ratio: number
}

export interface SavedFile {
  docId: string
  source: string
  name: string
  bytes: number
  width: number
  height: number
  exif: boolean
}

export interface FailedFile {
  docId: string
  source: string
  reason: LocalText
}

export interface ExportResult {
  saved: SavedFile[]
  failed: FailedFile[]
  cancelled: boolean
  where: 'folder' | 'download'
}

export interface ExportJob {
  docIds: string[]
  settings: ExportSettings
  /** 주면 그 폴더에 쓴다. 없으면 하나씩 내려받는다 */
  dir?: FileSystemDirectoryHandle | null
  signal?: AbortSignal
  onProgress?: (p: ExportProgress) => void
}

type FailCode = 'closed' | 'open' | 'render' | 'unsupported' | 'encode' | 'write'

class ExportError extends Error {
  readonly code: FailCode
  constructor(code: FailCode, cause?: unknown) {
    super(`export: ${code}`)
    this.name = 'ExportError'
    this.code = code
    this.cause = cause
  }
}

/** 실패 안내: 까닭 + 다음 할 일 */
function reasonOf(code: FailCode, settings: ExportSettings): LocalText {
  const fmt = FORMATS[settings.format].label
  switch (code) {
    case 'closed':
      return { ko: '내보내는 동안 사진이 닫혔어요. 다시 열어서 내보내 주세요.', en: 'The photo was closed during export. Open it again and export.' }
    case 'open':
      return { ko: '사진을 열지 못했어요. 필름스트립에서 눌러 열리는지 확인해 주세요.', en: 'The photo could not be opened. Click it in the filmstrip to check that it opens.' }
    case 'unsupported':
      return { ko: `이 브라우저는 ${fmt} 로 저장하지 못해요. JPEG 로 바꿔 다시 해 보세요.`, en: `This browser cannot save ${fmt}. Switch to JPEG and try again.` }
    case 'encode':
      return { ko: '파일로 만들지 못했어요. 크기를 줄여 다시 해 보세요.', en: 'The file could not be created. Try a smaller size.' }
    case 'write':
      return { ko: '폴더에 쓰지 못했어요. 폴더를 다시 고르거나 「폴더를 골라 한꺼번에 저장」을 끄고 내려받아 보세요.', en: 'Could not write to the folder. Pick the folder again, or turn off “Pick a folder” and download instead.' }
    default:
      return { ko: '그리는 중에 멈췄어요. 크기를 줄이거나 다른 탭을 닫고 다시 해 보세요.', en: 'Rendering stopped. Try a smaller size or close other tabs, then try again.' }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 단계별 몫(한 장 안에서 끝나는 자리) */
const STAGE_END: Record<ExportStage, number> = { open: 0.06, render: 0.86, encode: 0.96, save: 1 }

function showDoc(id: string, signal?: AbortSignal): Promise<boolean> {
  if (!signal) return editor().showDoc(id)
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<boolean>((resolve, reject) => {
    const onAbort = (): void => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
    void editor()
      .showDoc(id)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** 한 장을 파일로. 그 문서가 렌더러에 올라와 있어야 한다 */
async function exportShown(id: string, job: ExportJob, onStage: (stage: ExportStage, part: number) => void): Promise<{ blob: Blob; width: number; height: number; exif: boolean }> {
  const { settings, signal } = job
  const doc = editor().docs.find((d) => d.id === id)
  const renderer = editor().getRenderer()
  if (!doc) throw new ExportError('closed')
  if (!renderer || !renderer.hasImage() || editor().shownId !== id || doc.width === 0) throw new ExportError('open')
  let canvas
  let plan
  try {
    const res = await renderOne(renderer, editor().exportParams(id), { width: doc.width, height: doc.height, linearSource: doc.linearSource }, settings, {
      signal,
      onProgress: (r) => onStage('render', r),
      // 창의 미리보기가 그려 둔 원본 크기 결과를 그대로 쓴다
      cacheKey: `${id}:${editor().imageRev}`,
    })
    canvas = res.canvas
    plan = res.plan
  } catch (err) {
    if (isAbort(err)) throw err
    throw new ExportError(editor().docs.some((d) => d.id === id) ? 'render' : 'closed', err)
  }
  onStage('encode', 0)
  let blob: Blob
  try {
    blob = await encodeCanvas(canvas, settings.format, settings.quality)
  } catch (err) {
    throw new ExportError(err instanceof EncodeError && err.code === 'unsupported' ? 'unsupported' : 'encode', err)
  }
  let exif = false
  if (settings.format === 'jpeg' && settings.keepExif) {
    const body = exifFor({ exif: runtime.decoded.get(id)?.exif, meta: doc.meta }, { width: plan.width, height: plan.height }, { stripGps: settings.stripGps })
    if (body) {
      blob = await attachExif(blob, body)
      exif = true
    }
  }
  return { blob, width: plan.width, height: plan.height, exif }
}

/**
 * 문서들을 같은 설정으로 차례로 내보낸다. 한 장이 실패해도 다음 장으로 간다.
 * 폴더를 주면 거기에 쓰고(같은 이름은 번호), 아니면 하나씩 내려받는다.
 */
export async function runExport(job: ExportJob): Promise<ExportResult> {
  const { docIds, settings, signal } = job
  const total = docIds.length
  const startId = editor().currentId
  const taken = new Set<string>()
  // 도중에 닫혀도 이름을 알 수 있게 먼저 적어 둔다
  const names = new Map(editor().docs.map((d) => [d.id, d.name]))
  const result: ExportResult = { saved: [], failed: [], cancelled: false, where: job.dir ? 'folder' : 'download' }
  for (let index = 0; index < total; index++) {
    const id = docIds[index]
    const source = names.get(id) ?? ''
    const report = (stage: ExportStage, part: number): void => {
      const from = stage === 'open' ? 0 : stage === 'render' ? STAGE_END.open : stage === 'encode' ? STAGE_END.render : STAGE_END.encode
      const local = from + (STAGE_END[stage] - from) * Math.min(1, Math.max(0, part))
      job.onProgress?.({ index, total, name: source, stage, ratio: (index + local) / total })
    }
    if (signal?.aborted) {
      result.cancelled = true
      break
    }
    try {
      if (!editor().docs.some((d) => d.id === id)) throw new ExportError('closed')
      report('open', 0)
      if (!(await showDoc(id, signal))) throw new ExportError(editor().docs.some((d) => d.id === id) ? 'open' : 'closed')
      report('render', 0)
      const file = await exportShown(id, job, report)
      if (signal?.aborted) throw abortError()
      report('save', 0)
      const wanted = exportName(source, settings.suffix, FORMATS[settings.format].ext)
      let name: string
      if (job.dir) {
        try {
          name = await writeToDirectory(job.dir, wanted, file.blob, taken)
        } catch (err) {
          throw new ExportError('write', err)
        }
      } else {
        name = uniqueName(wanted, taken)
        downloadBlob(file.blob, name)
        if (index < total - 1) await sleep(DOWNLOAD_GAP)
      }
      result.saved.push({ docId: id, source, name, bytes: file.blob.size, width: file.width, height: file.height, exif: file.exif })
      report('save', 1)
    } catch (err) {
      if (isAbort(err) || signal?.aborted) {
        result.cancelled = true
        break
      }
      console.warn('[내보내기] 실패', source, err)
      result.failed.push({ docId: id, source, reason: reasonOf(err instanceof ExportError ? err.code : 'render', settings) })
    }
  }
  // 처음 보던 사진으로 돌아간다
  const s = editor()
  if (startId && s.currentId !== startId && s.docs.some((d) => d.id === startId)) s.selectDoc(startId)
  return result
}
