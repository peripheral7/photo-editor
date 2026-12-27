// 자동 · 필터 탭 아래 한 줄: 그레인 양. 조정 탭 효과 구역과 같은 값(effects.grain) · 같은 슬라이더
import '../../styles/grain.css'
import { t } from '../i18n'
import { ParamSlider } from '../kit'

export const GRAIN_PATHS = ['effects.grain', 'effects.grainSize', 'effects.grainRough', 'effects.grainColor'] as const

export function GrainRow({ note }: { note?: string | null }) {
  return (
    <div className="grain-row">
      <ParamSlider path="effects.grain" label={t('그레인', 'Grain')} />
      {note && <p className="panel-hint">{note}</p>}
    </div>
  )
}
