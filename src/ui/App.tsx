// 화면 뼈대: 위 띠 / 보기 창 / 패널 / 필름스트립 + 알림 · 풍선 글 · 대화창
import { useEffect } from 'react'
import { bootEditor, editor, useEditor } from '../state'
import { ExportDialog } from './dialogs/ExportDialog'
import { PresetsDialog } from './dialogs/PresetsDialog'
import { ShortcutsDialog } from './dialogs/ShortcutsDialog'
import { EmptyState } from './EmptyState'
import { useFileDrop } from './files'
import { Filmstrip } from './Filmstrip'
import { t, useLang } from './i18n'
import { Toaster, TooltipLayer } from './kit'
import { Panel } from './Panel'
import { useShortcuts } from './shortcuts'
import { TopBar } from './TopBar'
import { Viewport } from './Viewport'

export function App() {
  const lang = useLang()
  useShortcuts()
  const dropping = useFileDrop()
  const count = useEditor((s) => s.docs.length)
  const hasDocs = count > 0
  const dialog = useEditor((s) => s.dialog)
  const close = (): void => editor().closeDialog()

  const docName = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.name ?? null)

  useEffect(() => {
    void bootEditor()
  }, [])

  useEffect(() => {
    const app = t('현상실', 'Darkroom')
    document.title = docName ? `${docName} — ${app}` : app
  }, [docName, lang])

  return (
    <div className="app" data-empty={!hasDocs || undefined} data-single={count === 1 || undefined}>
      <TopBar />
      <main className="app-view">
        <Viewport />
        {!hasDocs && <EmptyState />}
      </main>
      {hasDocs && <Filmstrip />}
      {hasDocs && <Panel />}
      <Toaster />
      <TooltipLayer />
      {dropping && (
        <div className="drop-veil" aria-hidden="true">
          <p>{t('놓으면 열어요', 'Drop to open')}</p>
        </div>
      )}
      <ExportDialog open={dialog === 'export'} onClose={close} />
      <PresetsDialog open={dialog === 'presets'} onClose={close} />
      <ShortcutsDialog open={dialog === 'shortcuts'} onClose={close} />
    </div>
  )
}
