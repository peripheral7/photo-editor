// 내보내기 창 — 임시 부품(2차에서 채운다: 형식 · 품질 · 크기 · EXIF · 여러 장 묶음은 src/export). 이 파일 이름 · 내보내는 이름(ExportDialog)은 그대로 둔다.
//
// props: { open: boolean; onClose: () => void }   — App 이 editor().dialog === 'export' 일 때 연다(Ctrl+E · 위 띠 단추)
// 읽기   useDoc() · useEditor((s) => s.docs)(여러 장) · useEditor((s) => s.selection)
// 그리기 r = editor().getRenderer()
//        p = modules.resolveParams(editor().exportParams(), { linearSource: doc.linearSource })    — exportParams = 꺼 둔 구역 반영 + 진짜 자르기
//        canvas = await r.renderFull(p, { maxEdge, onProgress, signal })
//        다른 문서를 내보내려면 그 문서를 먼저 띄워야 한다(editor().selectDoc(id) 뒤 shownId 가 바뀔 때까지 기다림) — 렌더러에는 한 장만 올라간다
// 부품   kit 의 Dialog(footer 에 단추) · Button · Slider · Tabs(variant="pill")
import { useRef, useState } from 'react'
import { editor, modules, useDoc, useImageReady } from '../../state'
import { t } from '../i18n'
import { Button, Dialog, Slider } from '../kit'

const DEFAULT_QUALITY = 92

function toBlob(canvas: HTMLCanvasElement | OffscreenCanvas, quality: number): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality })
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
}

export function ExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const doc = useDoc()
  const ready = useImageReady()
  const [quality, setQuality] = useState(DEFAULT_QUALITY)
  const [progress, setProgress] = useState<number | null>(null)
  const abort = useRef<AbortController | null>(null)

  const run = async (): Promise<void> => {
    const r = editor().getRenderer()
    if (!r || !doc) return
    const ac = new AbortController()
    abort.current = ac
    setProgress(0)
    try {
      const params = modules.resolveParams(editor().exportParams(), { linearSource: doc.linearSource })
      const canvas = await r.renderFull(params, { onProgress: setProgress, signal: ac.signal })
      const blob = await toBlob(canvas, quality / 100)
      if (!blob) throw new Error('인코딩 실패')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${doc.name.replace(/\.[^.]+$/, '')}-edit.jpg`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      editor().toast(t('사진을 저장했어요.', 'Photo saved.'), 'ok')
      onClose()
    } catch (err) {
      if (!ac.signal.aborted) {
        console.warn('[내보내기] 실패', err)
        editor().toast(t('내보내지 못했어요. 크기를 줄여 다시 해 보세요.', 'Export failed. Try a smaller size.'), 'error')
      }
    } finally {
      abort.current = null
      setProgress(null)
    }
  }

  const close = (): void => {
    abort.current?.abort()
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('내보내기', 'Export')}
      size="s"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('취소', 'Cancel')}
          </Button>
          <Button variant="primary" disabled={!ready || progress !== null} onClick={() => void run()}>
            {progress === null ? t('JPG 로 저장', 'Save as JPG') : `${Math.round(progress * 100)}%`}
          </Button>
        </>
      }
    >
      <Slider label={t('품질', 'Quality')} value={quality} min={50} max={100} def={DEFAULT_QUALITY} origin={50} onChange={setQuality} />
    </Dialog>
  )
}
