// 「조정」 탭 — 구역을 위에서 아래로 놓기만 한다. 값 구독은 구역 · 슬라이더가 저마다 좁게.
//
// 구역  화이트밸런스 · 빛 · 곡선 · 색 · 색상별 · 색 보정 · 흑백 · 질감 · 세부 · 효과
// 부품  panels/adjust/*  ·  모양 styles/adjust*.css
import '../../styles/adjust.css'
import '../../styles/adjust-curve.css'
import '../../styles/adjust-wheel.css'
import { CurveSection } from './adjust/CurveSection'
import { GradingSection } from './adjust/GradingSection'
import { WbSection } from './adjust/WbSection'
import { ColorSection, DetailSection, EffectsSection, HslSection, LightSection, MonoSection, TextureSection } from './adjust/sections'

export function AdjustPanel() {
  return (
    <div className="adjust">
      <WbSection />
      <LightSection />
      <CurveSection />
      <ColorSection />
      <HslSection />
      <GradingSection />
      <MonoSection />
      <TextureSection />
      <DetailSection />
      <EffectsSection />
    </div>
  )
}
