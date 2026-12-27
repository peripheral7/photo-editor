// 「부분」 탭 — 이 탭이 보이는 동안 도구는 'mask'. 보기 창의 손잡이는 overlays/MaskOverlay.tsx. props 없음.
//
// 선형 · 원형 더하기(MAX_MASKS 까지) · 목록(고르기 · 범위 뒤집기 · 켜고 끄기 · 지우기) · 범위 보기 · 고른 것의 보정 슬라이더.
import { defaultMaskAdjust } from '../../core/defaults'
import { MAX_MASKS, type LocalMask, type MaskType } from '../../core/types'
import { editor, useEditor, useImageReady, useValue } from '../../state'
import { t } from '../i18n'
import { redact, useRedact } from '../../redact/session'
import { Button, Icon, IconButton, ParamSlider, Section, Tabs, type TabItem } from '../kit'
import { placeMask } from '../overlays/maskMath'
import { TEMP_TRACK, TINT_TRACK } from './adjust/common'
import { RedactPanel } from './RedactPanel'
import '../../styles/mask.css'

const ZERO = JSON.stringify(defaultMaskAdjust())

const typeName = (type: MaskType): string => (type === 'linear' ? t('선형', 'Linear') : t('원형', 'Radial'))

function add(type: MaskType): void {
  const s = editor()
  const d = s.current()
  if (!d) return
  s.addMask(type, d.width > 0 ? placeMask(type, d.params.geometry, d.width, d.height) : undefined)
}

/** 「부분」 탭: 위에서 「부분 보정」 · 「가리기」 를 고른다 */
export function MaskPanel() {
  const sub = useRedact((s) => s.sub)
  const subs: TabItem<'adjust' | 'redact'>[] = [
    { id: 'adjust', label: t('부분 보정', 'Adjust') },
    { id: 'redact', label: t('가리기', 'Cover') },
  ]
  return (
    <>
      <div className="panel-pad mask-sub">
        <Tabs items={subs} value={sub} onChange={(id) => redact.setSub(id)} label={t('부분 도구', 'Area tool')} variant="pill" />
      </div>
      {sub === 'redact' ? <RedactPanel /> : <MaskAdjustPanel />}
    </>
  )
}

function MaskAdjustPanel() {
  const masks = useValue<LocalMask[]>('masks')
  const activeId = useEditor((s) => s.activeMaskId)
  const overlay = useEditor((s) => s.flags.maskOverlay)
  const ready = useImageReady()
  const index = masks.findIndex((m) => m.id === activeId)
  const active = index >= 0 ? masks[index] : null
  const full = masks.length >= MAX_MASKS
  const name = active ? `${typeName(active.type)} ${index + 1}` : ''

  return (
    <div className="mask-panel">
      <div className="panel-pad">
        <div className="mask-add">
          <Button icon="linear" disabled={!ready || full} onClick={() => add('linear')}>
            {typeName('linear')}
          </Button>
          <Button icon="radial" disabled={!ready || full} onClick={() => add('radial')}>
            {typeName('radial')}
          </Button>
          <span className="mask-add-gap" />
          <IconButton
            icon="mask"
            label={t('범위 보기', 'Show area')}
            shortcut="O"
            pressed={overlay !== null}
            disabled={!active}
            onClick={() => editor().setFlags({ maskOverlay: overlay === null ? activeId : null })}
          />
        </div>
        {masks.length === 0 && <p className="panel-hint">{t('하늘이나 얼굴처럼 한 부분만 따로 보정해요.', 'Adjust just one area, like the sky or a face.')}</p>}
        {full && <p className="panel-hint">{t(`${MAX_MASKS}개까지 쓸 수 있어요.`, `You can use up to ${MAX_MASKS}.`)}</p>}
        {masks.length > 0 && (
          <ul className="panel-list">
            {masks.map((m, i) => {
              const label = `${typeName(m.type)} ${i + 1}`
              return (
                <li key={m.id} className="panel-list-item" data-current={m.id === activeId || undefined} data-off={!m.on || undefined}>
                  <button type="button" className="panel-list-pick" aria-pressed={m.id === activeId} onClick={() => editor().setActiveMask(m.id)}>
                    <span className="mask-item-icon">
                      <Icon name={m.type} />
                    </span>
                    {label}
                  </button>
                  <IconButton
                    icon="sync"
                    size="s"
                    label={t(`${label} 범위 뒤집기`, `Invert ${label}`)}
                    pressed={m.invert}
                    onClick={() => editor().updateMask(m.id, { invert: !m.invert }, { commit: true, label: t('범위 뒤집기', 'Invert mask') })}
                  />
                  <IconButton
                    icon={m.on ? 'eye' : 'eyeOff'}
                    size="s"
                    label={m.on ? t(`${label} 끄기`, `Turn off ${label}`) : t(`${label} 켜기`, `Turn on ${label}`)}
                    pressed={!m.on}
                    onClick={() => editor().updateMask(m.id, { on: !m.on }, { commit: true, label: m.on ? t('부분 보정 끄기', 'Turn off mask') : t('부분 보정 켜기', 'Turn on mask') })}
                  />
                  <IconButton icon="trash" size="s" label={t(`${label} 지우기`, `Remove ${label}`)} onClick={() => editor().removeMask(m.id)} />
                </li>
              )
            })}
          </ul>
        )}
        {masks.length > 0 && !active && <p className="panel-hint">{t('목록이나 사진 위의 점을 눌러 고르세요.', 'Pick one from the list or tap its dot on the photo.')}</p>}
      </div>
      {active && (
        <Section
          id="mask-adjust"
          title={t(`${name} 보정`, `${name} adjustments`)}
          changed={JSON.stringify(active.adj) !== ZERO}
          onReset={() => editor().updateMask(active.id, { adj: defaultMaskAdjust() }, { commit: true, label: t('부분 보정값 처음으로', 'Reset mask adjustments') })}
        >
          <ParamSlider path={`masks.${index}.adj.exposure`} label={t('노출', 'Exposure')} />
          <ParamSlider path={`masks.${index}.adj.contrast`} label={t('대비', 'Contrast')} />
          <ParamSlider path={`masks.${index}.adj.highlights`} label={t('하이라이트', 'Highlights')} />
          <ParamSlider path={`masks.${index}.adj.shadows`} label={t('섀도', 'Shadows')} />
          <ParamSlider path={`masks.${index}.adj.temp`} label={t('색온도', 'Temp')} track={TEMP_TRACK} />
          <ParamSlider path={`masks.${index}.adj.tint`} label={t('색조', 'Tint')} track={TINT_TRACK} />
          <ParamSlider path={`masks.${index}.adj.saturation`} label={t('채도', 'Saturation')} />
          <ParamSlider path={`masks.${index}.adj.clarity`} label={t('명료도', 'Clarity')} />
          {active.type === 'radial' && <ParamSlider path={`masks.${index}.feather`} label={t('경계 부드럽게', 'Feather')} />}
        </Section>
      )}
    </div>
  )
}
