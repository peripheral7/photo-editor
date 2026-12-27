// 슬라이더로만 된 구역들: 빛 · 색 · 색상별 · 흑백 · 질감 · 세부 · 효과
import { useState } from 'react'
import { HUE_CENTERS, type BaseTone } from '../../../core/types'
import { editor, modules, useEditor, useValue } from '../../../state'
import { t } from '../../i18n'
import { Button, ParamSection, Tabs, type TabItem } from '../../kit'
import { AdjGroup, AdjRow, AdjSlider, currentDoc, hueTrack, lumTrack, satTrack, useHasDoc, useIsRaw } from './common'
import { AutoButton } from './WbSection'

const DETAIL_MIN_ZOOM = modules.DETAIL_MIN_SCALE
const HUE_SHIFT_DEG = modules.HSL_HUE_DEG

const BANDS: [string, string][] = [
  ['빨강', 'Red'],
  ['주황', 'Orange'],
  ['노랑', 'Yellow'],
  ['초록', 'Green'],
  ['청록', 'Aqua'],
  ['파랑', 'Blue'],
  ['보라', 'Purple'],
  ['자홍', 'Magenta'],
]

const mark = (label: string, on: boolean): string => (on ? `${label} •` : label)

// ───────── 빛 ─────────

function BaseTonePick() {
  const base = useValue<BaseTone>('profile.base')
  const items: TabItem<BaseTone>[] = [
    { id: 'auto', label: t('자동', 'Auto') },
    { id: 'standard', label: t('표준', 'Standard') },
    { id: 'none', label: t('없음', 'None') },
  ]
  return (
    <AdjRow label={t('기본 톤', 'Base tone')}>
      <Tabs variant="pill" items={items} value={base} label={t('기본 톤', 'Base tone')} onChange={(id) => editor().setValue('profile.base', id, { commit: true, label: t('기본 톤', 'Base tone') })} />
    </AdjRow>
  )
}

export function LightSection() {
  const raw = useIsRaw()
  const custom = useEditor((s) => (currentDoc(s)?.params.profile.base ?? 'auto') !== 'auto')
  return (
    <ParamSection id="adj-light" title={t('빛', 'Light')} paths={['light', 'profile']} aside={<AutoButton kind="tone" />}>
      {(raw || custom) && <BaseTonePick />}
      <AdjSlider path="light.exposure" label={t('노출', 'Exposure')} />
      <AdjSlider path="light.contrast" label={t('대비', 'Contrast')} />
      <AdjSlider path="light.highlights" label={t('하이라이트', 'Highlights')} />
      <AdjSlider path="light.shadows" label={t('섀도', 'Shadows')} />
      <AdjSlider path="light.whites" label={t('화이트', 'Whites')} />
      <AdjSlider path="light.blacks" label={t('블랙', 'Blacks')} />
    </ParamSection>
  )
}

// ───────── 색 ─────────

const VIBRANCE_TRACK = 'linear-gradient(to right, hsl(210 6% 46%), hsl(205 60% 52%), hsl(150 60% 48%), hsl(45 75% 52%))'
const SATURATION_TRACK = 'linear-gradient(to right, hsl(0 0% 46%), hsl(0 62% 52%), hsl(60 62% 50%), hsl(120 55% 46%), hsl(200 62% 52%), hsl(280 55% 56%))'

export function ColorSection() {
  return (
    <ParamSection id="adj-color" title={t('색', 'Color')} paths={['presence.vibrance', 'presence.saturation']}>
      <AdjSlider path="presence.vibrance" label={t('생동감', 'Vibrance')} track={VIBRANCE_TRACK} />
      <AdjSlider path="presence.saturation" label={t('채도', 'Saturation')} track={SATURATION_TRACK} />
    </ParamSection>
  )
}

// ───────── 색상별 ─────────

type HslMode = 'hue' | 'sat' | 'lum'

export function HslSection() {
  const [mode, setMode] = useState<HslMode>('sat')
  // 탭마다 바뀐 칸이 있는지('101' 꼴)
  const changed = useEditor((s) => {
    const h = currentDoc(s)?.params.hsl
    return h ? [h.hue, h.sat, h.lum].map((a) => (a.some((v) => v !== 0) ? '1' : '0')).join('') : '000'
  })
  const names: Record<HslMode, string> = { hue: t('색상', 'Hue'), sat: t('채도', 'Saturation'), lum: t('밝기', 'Luminance') }
  const items: TabItem<HslMode>[] = [
    { id: 'hue', label: mark(names.hue, changed[0] === '1') },
    { id: 'sat', label: mark(names.sat, changed[1] === '1') },
    { id: 'lum', label: mark(names.lum, changed[2] === '1') },
  ]
  return (
    <ParamSection id="adj-hsl" title={t('색상별', 'Color mixer')} paths={['hsl']} defaultCollapsed>
      <div className="adj-tabs">
        <Tabs variant="pill" items={items} value={mode} onChange={setMode} label={t('바꿀 것', 'Property')} />
      </div>
      {BANDS.map(([ko, en], i) => {
        const hue = HUE_CENTERS[i]
        const name = t(ko, en)
        return (
          <AdjSlider
            key={`${mode}-${i}`}
            path={`hsl.${mode}.${i}`}
            label={name}
            history={`${names[mode]} · ${name}`}
            track={mode === 'hue' ? hueTrack(hue, HUE_SHIFT_DEG) : mode === 'sat' ? satTrack(hue) : lumTrack(hue)}
          />
        )
      })}
    </ParamSection>
  )
}

// ───────── 흑백 ─────────

export function MonoSection() {
  const on = useValue<boolean>('mono.on')
  const hasDoc = useHasDoc()
  // 흑백 필터를 쓰는 중에도 색상별 밝기가 먹는다
  const byLook = useEditor((s) => !!modules.getLook(currentDoc(s)?.params.look.id ?? null)?.patch.mono?.on)
  const label = t('흑백', 'Black & white')
  return (
    <ParamSection id="adj-mono" title={label} paths={['mono']} defaultCollapsed>
      <Button
        block
        pressed={on}
        disabled={!hasDoc}
        icon={on ? 'check' : undefined}
        onClick={() => editor().setValue('mono.on', !on, { commit: true, label: on ? t('흑백 끄기', 'Color') : t('흑백 켜기', 'Black & white') })}
      >
        {on ? t('흑백으로 보는 중', 'Black & white is on') : t('흑백으로 바꾸기', 'Convert to black & white')}
      </Button>
      <AdjGroup title={t('색상별 밝기', 'Brightness by color')}>
        {BANDS.map(([ko, en], i) => (
          <AdjSlider key={i} path={`mono.mix.${i}`} label={t(ko, en)} history={`${label} · ${t(ko, en)}`} track={lumTrack(HUE_CENTERS[i])} disabled={!hasDoc || !(on || byLook)} />
        ))}
      </AdjGroup>
    </ParamSection>
  )
}

// ───────── 질감 ─────────

export function TextureSection() {
  return (
    <ParamSection id="adj-texture" title={t('질감', 'Presence')} paths={['presence.texture', 'presence.clarity', 'presence.dehaze']}>
      <AdjSlider path="presence.texture" label={t('잔결', 'Texture')} />
      <AdjSlider path="presence.clarity" label={t('명료도', 'Clarity')} />
      <AdjSlider path="presence.dehaze" label={t('디헤이즈', 'Dehaze')} />
    </ParamSection>
  )
}

// ───────── 세부 ─────────

function ZoomHint() {
  const small = useEditor((s) => s.currentId !== null && s.shownId === s.currentId && s.viewTransform().scale < DETAIL_MIN_ZOOM)
  if (!small) return null
  return (
    <div className="adj-hint" role="note">
      <p>{t('30%보다 작게 보는 동안에는 화면에 안 보여요.', 'Not shown while zoomed below 30%.')}</p>
      <Button size="s" onClick={() => editor().zoomTo(1)}>
        {t('100%로 보기', 'View at 100%')}
      </Button>
    </div>
  )
}

export function DetailSection() {
  const sharpenOff = useValue<number>('detail.sharpen') === 0
  const hasDoc = useHasDoc()
  return (
    <ParamSection id="adj-detail" title={t('세부', 'Detail')} paths={['detail']} defaultCollapsed>
      <ZoomHint />
      <AdjGroup title={t('선명하게', 'Sharpening')}>
        <AdjSlider path="detail.sharpen" label={t('양', 'Amount')} history={t('선명하게', 'Sharpening')} />
        <AdjSlider path="detail.sharpenRadius" label={t('반경', 'Radius')} history={t('선명 반경', 'Sharpen radius')} disabled={!hasDoc || sharpenOff} />
        <AdjSlider path="detail.sharpenMasking" label={t('마스킹', 'Masking')} history={t('선명 마스킹', 'Sharpen masking')} disabled={!hasDoc || sharpenOff} />
      </AdjGroup>
      <AdjGroup title={t('노이즈 줄이기', 'Noise reduction')}>
        <AdjSlider path="detail.noise" label={t('밝기', 'Luminance')} history={t('노이즈 줄이기', 'Noise reduction')} />
        <AdjSlider path="detail.colorNoise" label={t('색', 'Color')} history={t('색 노이즈 줄이기', 'Color noise reduction')} />
      </AdjGroup>
    </ParamSection>
  )
}

// ───────── 효과 ─────────

// 그레인은 작게 보면 평균되어 약해 보인다
const GRAIN_FULL_ZOOM = 0.5

function GrainZoomHint() {
  const small = useEditor((s) => s.currentId !== null && s.shownId === s.currentId && s.viewTransform().scale < GRAIN_FULL_ZOOM)
  if (!small) return null
  return (
    <div className="adj-hint" role="note">
      <p>{t('작게 보는 동안에는 약하게 보여요.', 'Looks weaker while zoomed out.')}</p>
      <Button size="s" onClick={() => editor().zoomTo(1)}>
        {t('100%로 보기', 'View at 100%')}
      </Button>
    </div>
  )
}

type GrainKind = 'mono' | 'color'

function GrainKindPick() {
  const color = useValue<boolean>('effects.grainColor')
  // 흑백 사진에는 색 알갱이가 없다
  const mono = useEditor((s) => {
    const p = currentDoc(s)?.params
    return !!p && (p.mono.on || !!modules.getLook(p.look.id)?.patch.mono?.on)
  })
  const label = t('알갱이', 'Grain type')
  const items: TabItem<GrainKind>[] = [
    { id: 'mono', label: t('흑백', 'Mono') },
    { id: 'color', label: t('색', 'Color'), disabled: mono },
  ]
  return (
    <AdjRow label={label}>
      <Tabs
        variant="pill"
        items={items}
        value={color && !mono ? 'color' : 'mono'}
        label={label}
        onChange={(id) => editor().setValue('effects.grainColor', id === 'color', { commit: true, label: id === 'color' ? t('색 알갱이', 'Color grain') : t('흑백 알갱이', 'Mono grain') })}
      />
    </AdjRow>
  )
}

export function EffectsSection() {
  const grainOn = useValue<number>('effects.grain') > 0
  const vignetteOn = useValue<number>('effects.vignette') !== 0
  return (
    <ParamSection id="adj-effects" title={t('효과', 'Effects')} paths={['effects']}>
      <AdjGroup title={t('그레인', 'Grain')}>
        <AdjSlider path="effects.grain" label={t('양', 'Amount')} history={t('그레인', 'Grain')} />
        {grainOn && (
          <>
            <AdjSlider path="effects.grainSize" label={t('크기', 'Size')} history={t('그레인 크기', 'Grain size')} />
            <AdjSlider path="effects.grainRough" label={t('거칠기', 'Roughness')} history={t('그레인 거칠기', 'Grain roughness')} />
            <GrainKindPick />
            <GrainZoomHint />
          </>
        )}
      </AdjGroup>
      <AdjGroup title={t('비네팅', 'Vignette')}>
        <AdjSlider path="effects.vignette" label={t('양', 'Amount')} history={t('비네팅', 'Vignette')} />
        {vignetteOn && (
          <>
            <AdjSlider path="effects.vignetteMid" label={t('중간점', 'Midpoint')} history={t('비네팅 중간점', 'Vignette midpoint')} />
            <AdjSlider path="effects.vignetteRound" label={t('둥글기', 'Roundness')} history={t('비네팅 둥글기', 'Vignette roundness')} />
            <AdjSlider path="effects.vignetteFeather" label={t('부드러움', 'Feather')} history={t('비네팅 부드러움', 'Vignette feather')} />
          </>
        )}
      </AdjGroup>
      <AdjGroup title={t('페이드 · 번짐', 'Fade & bloom')}>
        <AdjSlider path="effects.fade" label={t('페이드', 'Fade')} />
        <AdjSlider path="effects.glow" label={t('글로우', 'Glow')} />
        <AdjSlider path="effects.halation" label={t('할레이션', 'Halation')} />
      </AdjGroup>
    </ParamSection>
  )
}
