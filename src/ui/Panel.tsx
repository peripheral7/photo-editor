// 오른쪽 패널(좁은 화면에서는 아래): 히스토그램 · 촬영 정보 · 탭 · 탭 내용
import { editor, useDoc, useEditor, type PanelTab } from '../state'
import { Histogram } from './Histogram'
import { fmtNum, t } from './i18n'
import { Tabs, type TabItem } from './kit'
import { AdjustPanel } from './panels/AdjustPanel'
import { AutoPanel } from './panels/AutoPanel'
import { CropPanel } from './panels/CropPanel'
import { LooksPanel } from './panels/LooksPanel'
import { MaskPanel } from './panels/MaskPanel'

const PANEL_ID = 'panel'

function shutterText(sec: number): string {
  if (sec >= 0.4) return `${fmtNum(sec, sec >= 10 ? 0 : 1)}s`
  return `1/${Math.round(1 / sec)}s`
}

function MetaLine() {
  const doc = useDoc()
  const m = doc?.meta
  if (!doc || !m) return <p className="panel-meta" />
  const shot = [
    m.iso ? `ISO ${m.iso}` : null,
    m.shutter ? shutterText(m.shutter) : null,
    m.aperture ? `f/${fmtNum(m.aperture, m.aperture % 1 === 0 ? 0 : 1)}` : null,
    m.focalLength ? `${Math.round(m.focalLength)}mm` : null,
  ].filter(Boolean)
  const file = [m.format, `${m.width} × ${m.height}`, m.model ?? null].filter(Boolean)
  return (
    <p className="panel-meta num" title={[...file, m.lens ?? null].filter(Boolean).join(' · ')}>
      <span>{file.join(' · ')}</span>
      {shot.length > 0 && <span>{shot.join(' · ')}</span>}
    </p>
  )
}

export function Panel() {
  const tab = useEditor((s) => s.tab)
  const items: TabItem<PanelTab>[] = [
    { id: 'auto', label: t('자동', 'Auto'), icon: 'auto' },
    { id: 'looks', label: t('필터', 'Looks'), icon: 'looks' },
    { id: 'adjust', label: t('조정', 'Adjust'), icon: 'adjust' },
    { id: 'crop', label: t('자르기', 'Crop'), icon: 'crop' },
    { id: 'mask', label: t('부분', 'Masks'), icon: 'mask' },
  ]
  return (
    <aside className="panel" aria-label={t('편집', 'Edit')}>
      <div className="panel-top">
        <Histogram />
        <MetaLine />
      </div>
      <div className="panel-tabs">
        <Tabs items={items} value={tab} onChange={(id) => editor().setTab(id)} label={t('편집 종류', 'Edit mode')} panelId={PANEL_ID} />
      </div>
      <div className="panel-body" role="tabpanel" id={`${PANEL_ID}-${tab}`} aria-labelledby={`${PANEL_ID}-tab-${tab}`} tabIndex={-1}>
        {tab === 'auto' && <AutoPanel />}
        {tab === 'looks' && <LooksPanel />}
        {tab === 'adjust' && <AdjustPanel />}
        {tab === 'crop' && <CropPanel />}
        {tab === 'mask' && <MaskPanel />}
      </div>
    </aside>
  )
}
