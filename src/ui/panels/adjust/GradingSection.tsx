// 색 보정: 그림자 · 중간 · 밝은 곳 · 전체 바퀴 + 혼합 · 균형
import { useState } from 'react'
import type { GradeWheel } from '../../../core/types'
import { editor, useEditor, useValue } from '../../../state'
import { t } from '../../i18n'
import { ParamSection, Slider, Tabs, type TabItem } from '../../kit'
import { ColorWheel } from './ColorWheel'
import { AdjGroup, AdjSlider, HUE_WHEEL_TRACK, currentDoc, satTrack, useHasDoc } from './common'

type WheelId = 'shadows' | 'midtones' | 'highlights' | 'global'
type View = 'all' | WheelId

const WHEELS: { id: WheelId; ko: string; en: string; short: string }[] = [
  { id: 'shadows', ko: '그림자', en: 'Shadows', short: 'Shadow' },
  { id: 'midtones', ko: '중간', en: 'Midtones', short: 'Mid' },
  { id: 'highlights', ko: '밝은 곳', en: 'Highlights', short: 'High' },
  { id: 'global', ko: '전체', en: 'Global', short: 'Global' },
]
const LUM_TRACK = 'linear-gradient(to right, hsl(0 0% 14%), hsl(0 0% 50%), hsl(0 0% 86%))'

const wheelLabel = (id: WheelId): string => {
  const w = WHEELS.find((x) => x.id === id) ?? WHEELS[0]
  return t(`${w.ko} 색`, `${w.en} color`)
}

/** 바퀴의 값 하나(색상 · 채도)를 숫자로도 */
function WheelValue({ id, part, label, max, track }: { id: WheelId; part: 'h' | 's'; label: string; max: number; track: string }) {
  const path = `grading.${id}.${part}`
  const value = useValue<number | undefined>(path) ?? 0
  const hasDoc = useHasDoc()
  return (
    <Slider
      label={label}
      value={value}
      min={0}
      max={max}
      step={1}
      def={0}
      track={track}
      disabled={!hasDoc}
      onChange={(v) => editor().setValue(path, v)}
      onCommit={() => editor().commit(wheelLabel(id))}
    />
  )
}

function Solo({ id }: { id: WheelId }) {
  const hue = useValue<GradeWheel | undefined>(`grading.${id}`)?.h ?? 0
  const w = WHEELS.find((x) => x.id === id) ?? WHEELS[0]
  return (
    <>
      <div className="wheel-solo">
        <ColorWheel path={`grading.${id}`} label={wheelLabel(id)} size="l" />
      </div>
      <WheelValue id={id} part="h" label={t('색상', 'Hue')} max={360} track={HUE_WHEEL_TRACK} />
      <WheelValue id={id} part="s" label={t('채도', 'Saturation')} max={100} track={satTrack(hue)} />
      <AdjSlider path={`grading.${id}.l`} label={t('밝기', 'Luminance')} history={t(`${w.ko} 밝기`, `${w.en} luminance`)} track={LUM_TRACK} />
    </>
  )
}

function ThreeWay() {
  return (
    <>
      <div className="wheels">
        {WHEELS.slice(0, 3).map((w) => (
          <div key={w.id} className="wheel-cell">
            <ColorWheel path={`grading.${w.id}`} label={wheelLabel(w.id)} />
            <span className="wheel-name" aria-hidden="true">
              {t(w.ko, w.en)}
            </span>
          </div>
        ))}
      </div>
      <AdjGroup title={t('밝기', 'Luminance')}>
        {WHEELS.slice(0, 3).map((w) => (
          <AdjSlider key={w.id} path={`grading.${w.id}.l`} label={t(w.ko, w.en)} history={t(`${w.ko} 밝기`, `${w.en} luminance`)} track={LUM_TRACK} />
        ))}
      </AdjGroup>
    </>
  )
}

export function GradingSection() {
  const [view, setView] = useState<View>('all')
  // 바퀴마다 손댔는지('1000' 꼴)
  const changed = useEditor((s) => {
    const g = currentDoc(s)?.params.grading
    return g ? WHEELS.map((w) => (g[w.id].s !== 0 || g[w.id].l !== 0 ? '1' : '0')).join('') : '0000'
  })
  const items: TabItem<View>[] = [
    { id: 'all', label: t('셋 같이', '3-way') },
    ...WHEELS.map((w, i) => ({ id: w.id as View, label: `${t(w.ko, w.short)}${changed[i] === '1' ? ' •' : ''}` })),
  ]
  return (
    <ParamSection id="adj-grading" title={t('색 보정', 'Color grading')} paths={['grading']} defaultCollapsed>
      <div className="adj-tabs">
        <Tabs variant="pill" items={items} value={view} onChange={setView} label={t('보정할 밝기 구간', 'Tonal range')} />
      </div>
      {view === 'all' ? <ThreeWay /> : <Solo key={view} id={view} />}
      <AdjGroup title={t('구간 나누기', 'Ranges')}>
        <AdjSlider path="grading.blending" label={t('혼합', 'Blending')} history={t('색 보정 혼합', 'Grading blending')} />
        <AdjSlider path="grading.balance" label={t('균형', 'Balance')} history={t('색 보정 균형', 'Grading balance')} />
      </AdjGroup>
    </ParamSection>
  )
}
