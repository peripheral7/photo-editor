// 「부분」 탭 — 임시 부품(2차에서 채운다). 이 파일 이름 · 내보내는 이름(MaskPanel)은 그대로 둔다.
//
// props: 없음. 이 탭이 보이는 동안 도구는 'mask' → overlays/MaskOverlay.tsx 가 손잡이를 그린다
// 읽기   useValue<LocalMask[]>('masks') · useEditor((s) => s.activeMaskId) · useEditor((s) => s.flags.maskOverlay) · MAX_MASKS
// 쓰기   editor().addMask('linear' | 'radial') → id(가득 차면 null, 알림은 스토어가 띄운다) · editor().removeMask(id) · editor().setActiveMask(id)
//        editor().updateMask(id, { on, invert, feather, adj: { exposure } }, { commit })       — 끄는 중에는 commit 없이, 놓으면 editor().commit(label)
//        <ParamSlider path={`masks.${index}.adj.exposure`} /> · <ParamSlider path={`masks.${index}.feather`} />(범위는 SLIDERS 의 mask.*)
//        범위 붉게 보기: editor().setFlags({ maskOverlay: id | null })(도구를 떠나면 스토어가 끈다)
// 부품   kit 의 Button · IconButton · ParamSlider · Section
import { MAX_MASKS, type LocalMask } from '../../core/types'
import { editor, useEditor, useValue } from '../../state'
import { t } from '../i18n'
import { Button, IconButton, ParamSlider } from '../kit'

export function MaskPanel() {
  const masks = useValue<LocalMask[]>('masks')
  const activeId = useEditor((s) => s.activeMaskId)
  const index = masks.findIndex((m) => m.id === activeId)
  const full = masks.length >= MAX_MASKS
  return (
    <div className="panel-pad">
      <div className="panel-row">
        <Button icon="linear" disabled={full} onClick={() => editor().addMask('linear')}>
          {t('선형', 'Linear')}
        </Button>
        <Button icon="radial" disabled={full} onClick={() => editor().addMask('radial')}>
          {t('원형', 'Radial')}
        </Button>
      </div>
      {masks.length === 0 && <p className="panel-hint">{t('하늘이나 얼굴처럼 한 부분만 따로 보정해요.', 'Adjust just one area, like the sky or a face.')}</p>}
      <ul className="panel-list">
        {masks.map((m, i) => (
          <li key={m.id} className="panel-list-item" data-current={m.id === activeId || undefined}>
            <button type="button" className="panel-list-pick" aria-pressed={m.id === activeId} onClick={() => editor().setActiveMask(m.id)}>
              {m.type === 'linear' ? t('선형', 'Linear') : t('원형', 'Radial')} {i + 1}
            </button>
            <IconButton icon={m.on ? 'eye' : 'eyeOff'} size="s" label={m.on ? t('끄기', 'Turn off') : t('켜기', 'Turn on')} pressed={!m.on} onClick={() => editor().updateMask(m.id, { on: !m.on }, { commit: true })} />
            <IconButton icon="trash" size="s" label={t('지우기', 'Remove')} onClick={() => editor().removeMask(m.id)} />
          </li>
        ))}
      </ul>
      {index >= 0 && (
        <>
          <ParamSlider path={`masks.${index}.adj.exposure`} label={t('노출', 'Exposure')} />
          <ParamSlider path={`masks.${index}.adj.contrast`} label={t('대비', 'Contrast')} />
          <ParamSlider path={`masks.${index}.adj.saturation`} label={t('채도', 'Saturation')} />
          <ParamSlider path={`masks.${index}.feather`} label={t('경계 부드럽게', 'Feather')} />
        </>
      )}
    </div>
  )
}
