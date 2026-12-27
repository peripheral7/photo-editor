// 곡선: 채널 탭 · 편집기 · 프리셋
import { useState } from 'react'
import { isIdentityCurve } from '../../../core/color'
import type { CurvePoint } from '../../../core/types'
import { editor, useEditor, useValue } from '../../../state'
import { t } from '../../i18n'
import { Button, ParamSection, Tabs, type TabItem } from '../../kit'
import { CurveEditor, type CurveChannel } from './CurveEditor'
import { currentDoc, useHasDoc } from './common'

const CHANNELS: CurveChannel[] = ['rgb', 'r', 'g', 'b']

const CURVE_PRESETS: { id: string; ko: string; en: string; points: CurvePoint[] }[] = [
  {
    id: 'linear',
    ko: '선형',
    en: 'Linear',
    points: [
      [0, 0],
      [1, 1],
    ],
  },
  {
    id: 'soft-s',
    ko: '약한 S',
    en: 'Soft S',
    points: [
      [0, 0],
      [0.25, 0.22],
      [0.75, 0.78],
      [1, 1],
    ],
  },
  {
    id: 'strong-s',
    ko: '강한 S',
    en: 'Strong S',
    points: [
      [0, 0],
      [0.25, 0.17],
      [0.75, 0.83],
      [1, 1],
    ],
  },
  {
    id: 'fade',
    ko: '페이드',
    en: 'Fade',
    points: [
      [0, 0.08],
      [0.25, 0.25],
      [0.75, 0.76],
      [1, 0.95],
    ],
  },
]

const samePoints = (a: CurvePoint[], b: CurvePoint[]): boolean => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1])

function CurvePresets({ channel }: { channel: CurveChannel }) {
  const points = useValue<CurvePoint[] | undefined>(`curve.${channel}`)
  const hasDoc = useHasDoc()
  return (
    <div className="adj-chips" role="group" aria-label={t('곡선 프리셋', 'Curve presets')}>
      {CURVE_PRESETS.map((x) => (
        <Button
          key={x.id}
          size="s"
          disabled={!hasDoc}
          pressed={!!points && samePoints(points, x.points)}
          onClick={() =>
            editor().setValue(
              `curve.${channel}`,
              x.points.map((p) => [p[0], p[1]] as CurvePoint),
              { commit: true, label: t(`곡선 ${x.ko}`, `${x.en} curve`) },
            )
          }
        >
          {t(x.ko, x.en)}
        </Button>
      ))}
    </div>
  )
}

export function CurveSection() {
  const [channel, setChannel] = useState<CurveChannel>('rgb')
  // 채널마다 손댔는지('1000' 꼴)
  const changed = useEditor((s) => {
    const c = currentDoc(s)?.params.curve
    return c ? CHANNELS.map((ch) => (isIdentityCurve(c[ch]) ? '0' : '1')).join('') : '0000'
  })
  const items: TabItem<CurveChannel>[] = [
    { id: 'rgb', label: 'RGB' },
    { id: 'r', label: 'R' },
    { id: 'g', label: 'G' },
    { id: 'b', label: 'B' },
  ].map((it, i) => ({ id: it.id as CurveChannel, label: changed[i] === '1' ? `${it.label} •` : it.label }))
  return (
    <ParamSection id="adj-curve" title={t('곡선', 'Curve')} paths={['curve']} defaultCollapsed>
      <div className="adj-tabs curve-tabs">
        <Tabs variant="pill" items={items} value={channel} onChange={setChannel} label={t('채널', 'Channel')} />
      </div>
      <CurveEditor key={channel} channel={channel} />
      <CurvePresets channel={channel} />
    </ParamSection>
  )
}
