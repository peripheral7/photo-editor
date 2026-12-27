// 아래 필름스트립: 연 사진들. 누르면 그 사진, Ctrl/⌘+누르기로 여러 장 골라 지금 설정 넣기
import { useEffect, useRef } from 'react'
import { editor, useEditor, type Doc } from '../state'
import { pickFiles } from './files'
import { t } from './i18n'
import { Button, Icon } from './kit'

function Frame({ doc, current, picked }: { doc: Doc; current: boolean; picked: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (current) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current])
  const edited = doc.historyIndex > 0 || doc.dirty
  return (
    <div ref={ref} className="strip-frame" data-current={current || undefined} data-picked={picked || undefined} data-status={doc.status}>
      <button
        type="button"
        className="strip-pick"
        aria-label={doc.name}
        aria-current={current ? 'true' : undefined}
        data-tip={doc.name}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey) {
            if (!current) editor().toggleSelect(doc.id)
          } else editor().selectDoc(doc.id)
        }}
      >
        {doc.thumb ? <img src={doc.thumb} alt="" draggable={false} /> : <Icon name="image" />}
      </button>
      {edited && <span className="strip-dot" role="img" aria-label={t('편집함', 'Edited')} />}
      {doc.status === 'error' && <span className="strip-flag" role="img" aria-label={t('열지 못함', 'Failed to open')} />}
      <button type="button" className="strip-close" aria-label={t(`${doc.name} 닫기`, `Close ${doc.name}`)} onClick={() => editor().closeDoc(doc.id)}>
        <Icon name="close" />
      </button>
    </div>
  )
}

export function Filmstrip() {
  const docs = useEditor((s) => s.docs)
  const currentId = useEditor((s) => s.currentId)
  const selection = useEditor((s) => s.selection)
  const targets = selection.filter((id) => id !== currentId)
  return (
    <nav className="strip" aria-label={t('연 사진', 'Open photos')}>
      {targets.length > 0 && (
        <div className="strip-sync">
          <Button
            size="s"
            icon="sync"
            onClick={() => {
              editor().syncTo(targets)
              editor().clearSelection()
            }}
          >
            {t(`고른 ${targets.length}장에 지금 설정 넣기`, `Apply settings to ${targets.length} selected`)}
          </Button>
          <Button size="s" variant="ghost" onClick={() => editor().clearSelection()}>
            {t('고르기 취소', 'Clear')}
          </Button>
        </div>
      )}
      <div className="strip-list">
        {docs.map((d) => (
          <Frame key={d.id} doc={d} current={d.id === currentId} picked={selection.includes(d.id)} />
        ))}
        <button type="button" className="strip-add" aria-label={t('사진 더 열기', 'Open more photos')} data-tip={t('사진 더 열기', 'Open more photos')} onClick={() => pickFiles()}>
          <Icon name="plus" />
        </button>
      </div>
    </nav>
  )
}
