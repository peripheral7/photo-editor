// 내 프리셋 창 — 임시 부품(2차에서 채운다: 미리보기 그림, 이름 고치기, 기하 · 부분 보정 포함 고르기, 파일로 내보내기/불러오기). 이 파일 이름 · 내보내는 이름(PresetsDialog)은 그대로 둔다.
//
// props: { open: boolean; onClose: () => void }   — App 이 editor().dialog === 'presets' 일 때 연다
// 읽기   useEditor((s) => s.presets) → UserPreset[]({ id, name, params, scope, createdAt }) — 기기 안(IndexedDB)에 남는다
// 쓰기   editor().savePreset(name, { geometry?, masks? }) → UserPreset | null · editor().applyPreset(id) · editor().renamePreset(id, name) · editor().deletePreset(id)
//        설정 복사 쪽: editor().copySettings() · editor().pasteSettings({ geometry?, masks? }) · editor().syncTo(docIds, scope)
// 부품   kit 의 Dialog · Button · IconButton
import { useState } from 'react'
import { editor, useEditor } from '../../state'
import { t } from '../i18n'
import { Button, Dialog, IconButton } from '../kit'

export function PresetsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const presets = useEditor((s) => s.presets)
  const [name, setName] = useState('')
  const save = (): void => {
    if (!editor().savePreset(name)) return
    setName('')
  }
  return (
    <Dialog open={open} onClose={onClose} title={t('내 프리셋', 'My presets')}>
      <form
        className="preset-new"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <input className="field" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t('지금 설정의 이름', 'Name for these settings')} aria-label={t('프리셋 이름', 'Preset name')} maxLength={40} />
        <Button type="submit" disabled={name.trim() === ''}>
          {t('저장', 'Save')}
        </Button>
      </form>
      {presets.length === 0 ? (
        <p className="panel-hint">{t('자주 쓰는 설정을 저장해 두면 다른 사진에 한 번에 넣을 수 있어요.', 'Save settings you use often and apply them to other photos in one click.')}</p>
      ) : (
        <ul className="panel-list">
          {presets.map((p) => (
            <li key={p.id} className="panel-list-item">
              <button
                type="button"
                className="panel-list-pick"
                onClick={() => {
                  editor().applyPreset(p.id)
                  onClose()
                }}
              >
                {p.name}
              </button>
              <IconButton icon="trash" size="s" label={t(`${p.name} 지우기`, `Delete ${p.name}`)} onClick={() => editor().deletePreset(p.id)} />
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
