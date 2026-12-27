// 「자르기」 탭 — 이 탭이 보이는 동안 도구는 'crop'(스토어가 맞춘다). 보기 창의 틀은 overlays/CropOverlay.tsx. props 없음.
//
// 결과 크기 · 비율(자유 · 원본 · 정해 둔 것 · 직접 입력 · 가로↔세로) · 90도 돌리기 · 뒤집기 · 자동 반듯하게 · 수평만 ·
// 기울임 · 수직 원근 · 수평 원근 · 기준선으로 맞추기(선 긋기 모드 · 세기) · 처음으로 · 취소 · 적용.
// 틀 계산과 기록은 overlays/cropSession.ts, 자동 · 기준선은 overlays/guideSession.ts 의 함수로만 한다(보기 창 틀과 같은 길).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { outputSize } from '../../core/geometry'
import type { Geometry } from '../../core/types'
import { editor, sliderSpec, useChanged, useImageReady, useSourceSize, useValue } from '../../state'
import { fmtNum, t } from '../i18n'
import { Button, IconButton, Slider } from '../kit'
import { applyCrop, cancelCrop, commitCrop, resetCrop, setAspect, setPerspective, straightenTo, swapOrientation } from '../overlays/cropSession'
import { GUIDE_MAX, GUIDE_MIN, GUIDE_STRENGTH_DEFAULT, autoUpright, clearGuides, guideCount, removeGuide, setGuideMode, setGuideStrength, useGuideStore, useGuides } from '../overlays/guideSession'
import '../../styles/crop.css'

const RATIOS = ['1:1', '4:5', '5:4', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16']
const CUSTOM_MAX = 10000

/** 직접 입력 칸의 글 → 비율 숫자(0 초과, 소수 셋째 자리까지). 아니면 null */
function parseSide(text: string): number | null {
  const n = Number(text.replace(',', '.').trim())
  if (!Number.isFinite(n) || n <= 0 || n > CUSTOM_MAX) return null
  return Math.round(n * 1000) / 1000
}

export function CropPanel() {
  const geo = useValue<Geometry>('geometry')
  const src = useSourceSize()
  const ready = useImageReady()
  const changed = useChanged(['geometry'])
  const spec = sliderSpec('geometry.straighten')
  const specV = sliderSpec('geometry.vertical')
  const specH = sliderSpec('geometry.horizontal')
  const vertical = geo.vertical ?? 0
  const horizontal = geo.horizontal ?? 0
  const degrees = (v: number): string => `${fmtNum(v, 1)}°`
  const guides = useGuides()
  const guideOn = useGuideStore((s) => s.on)
  const guideActive = useGuideStore((s) => s.active)
  const guideStrength = useGuideStore((s) => s.strength)
  const guideNudge = useGuideStore((s) => s.nudge)
  const guideBox = useRef<HTMLDivElement>(null)

  // 좁은 화면: 선 긋기를 켜면 그 칸이 보이게
  useEffect(() => {
    if (guideOn) guideBox.current?.scrollIntoView({ block: 'nearest' })
  }, [guideOn])
  const { aspect } = geo
  const custom = aspect !== null && aspect !== 'original' && !RATIOS.includes(aspect)
  const [side, setSide] = useState<{ w: string; h: string }>({ w: '', h: '' })

  // 직접 넣은 비율이면 칸에 보여 준다
  useEffect(() => {
    const m = custom && aspect ? /^([\d.]+):([\d.]+)$/.exec(aspect) : null
    setSide(m ? { w: m[1], h: m[2] } : { w: '', h: '' })
  }, [aspect, custom])

  const out = outputSize(geo, Math.max(1, src.width), Math.max(1, src.height))

  const applyCustom = (): void => {
    const w = parseSide(side.w)
    const h = parseSide(side.h)
    if (w === null || h === null) return
    const next = `${w}:${h}`
    if (next !== aspect) setAspect(next)
  }

  const onCustomKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      applyCustom()
      e.currentTarget.select()
    }
  }

  const chip = (id: string | null, label: string) => (
    <button key={id ?? 'free'} type="button" className="choice num" aria-pressed={aspect === id} disabled={!ready} data-crop-enter="" onClick={() => setAspect(id)}>
      {label}
    </button>
  )

  return (
    <div className="panel-pad crop-panel">
      <p className="crop-size">
        <span>{t('결과 크기', 'Result size')}</span>
        <span className="crop-size-value num">{ready ? `${out.width} × ${out.height}` : '—'}</span>
      </p>

      <div className="crop-ratios" role="group" aria-label={t('비율', 'Ratio')}>
        {chip(null, t('자유', 'Free'))}
        {chip('original', t('원본', 'Original'))}
        {RATIOS.map((r) => chip(r, r))}
      </div>
      <div className="crop-custom">
        <span className="crop-custom-label">{t('직접 입력', 'Custom')}</span>
        <input
          className="field num"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={!ready}
          placeholder={t('가로', 'W')}
          aria-label={t('비율 가로', 'Ratio width')}
          data-current={custom || undefined}
          value={side.w}
          onChange={(e) => setSide({ ...side, w: e.currentTarget.value })}
          onBlur={applyCustom}
          onKeyDown={onCustomKey}
        />
        <span aria-hidden="true">:</span>
        <input
          className="field num"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={!ready}
          placeholder={t('세로', 'H')}
          aria-label={t('비율 세로', 'Ratio height')}
          data-current={custom || undefined}
          value={side.h}
          onChange={(e) => setSide({ ...side, h: e.currentTarget.value })}
          onBlur={applyCustom}
          onKeyDown={onCustomKey}
        />
        <IconButton icon="sync" label={t('가로 ↔ 세로 바꾸기', 'Swap width and height')} disabled={!ready} data-crop-enter="" onClick={swapOrientation} />
      </div>

      <div className="crop-tools">
        <IconButton icon="rotateCcw" label={t('왼쪽으로 90도', 'Rotate left 90°')} disabled={!ready} data-crop-enter="" onClick={() => editor().rotate90(-1)} />
        <IconButton icon="rotateCw" label={t('오른쪽으로 90도', 'Rotate right 90°')} disabled={!ready} data-crop-enter="" onClick={() => editor().rotate90(1)} />
        <IconButton icon="flipH" label={t('좌우 뒤집기', 'Flip horizontal')} disabled={!ready} data-crop-enter="" onClick={() => editor().flip('h')} />
        <IconButton icon="flipV" label={t('상하 뒤집기', 'Flip vertical')} disabled={!ready} data-crop-enter="" onClick={() => editor().flip('v')} />
      </div>

      <div className="crop-auto">
        <Button icon="auto" className="crop-auto-main" disabled={!ready} onClick={() => autoUpright('auto')}>
          {t('자동 반듯하게', 'Auto upright')}
        </Button>
        <Button variant="ghost" disabled={!ready} onClick={() => autoUpright('level')}>
          {t('수평만', 'Level only')}
        </Button>
      </div>

      <Slider
        label={t('기울임', 'Straighten')}
        value={geo.straighten}
        min={spec.min}
        max={spec.max}
        step={spec.step}
        def={spec.def}
        format={degrees}
        disabled={!ready}
        onChange={straightenTo}
        onCommit={() => commitCrop('straighten')}
      />
      <Slider
        label={t('수직 원근', 'Vertical')}
        value={vertical}
        min={specV.min}
        max={specV.max}
        step={specV.step}
        def={specV.def}
        format={degrees}
        disabled={!ready}
        onChange={(v) => setPerspective(v, horizontal)}
        onCommit={() => commitCrop('perspective')}
      />
      <Slider
        label={t('수평 원근', 'Horizontal')}
        value={horizontal}
        min={specH.min}
        max={specH.max}
        step={specH.step}
        def={specH.def}
        format={degrees}
        disabled={!ready}
        onChange={(v) => setPerspective(vertical, v)}
        onCommit={() => commitCrop('perspective')}
      />
      <p className="panel-hint">{t('틀 밖을 끌어도 기울일 수 있어요.', 'You can also drag outside the frame to straighten.')}</p>

      <Button block className="crop-guide-toggle" pressed={guideOn} data-nudge={(guideNudge && !guideOn) || undefined} disabled={!ready} onClick={() => setGuideMode(!guideOn)}>
        {t('기준선으로 맞추기', 'Align with guides')}
      </Button>
      {guideOn && (
        <div className="crop-guides" ref={guideBox}>
          <p className="panel-hint">{t('반듯해야 할 선을 따라 끌어 주세요. 두 개부터 맞춰요. 선을 누르면 고칠 수 있어요.', 'Drag along lines that should be straight. Two or more will align. Tap a line to edit it.')}</p>
          <p className="crop-guide-count num" data-ready={guides.length >= GUIDE_MIN || undefined}>
            <span className="crop-guide-key" data-kind="v" aria-hidden="true" />
            <span>{t(`세로선 ${guideCount(guides, 'v')}/${GUIDE_MAX}`, `Vertical ${guideCount(guides, 'v')}/${GUIDE_MAX}`)}</span>
            <span className="crop-guide-key" data-kind="h" aria-hidden="true" />
            <span>{t(`가로선 ${guideCount(guides, 'h')}/${GUIDE_MAX}`, `Horizontal ${guideCount(guides, 'h')}/${GUIDE_MAX}`)}</span>
          </p>
          <Slider
            label={t('세기', 'Amount')}
            value={guideStrength}
            min={0}
            max={100}
            step={1}
            def={GUIDE_STRENGTH_DEFAULT}
            origin={0}
            format={(v) => `${fmtNum(v, 0)}%`}
            disabled={!ready || guides.length < GUIDE_MIN}
            onChange={(v) => setGuideStrength(v)}
            onCommit={(v) => setGuideStrength(v, true)}
          />
          <div className="crop-guide-tools">
            <Button size="s" icon="trash" disabled={guideActive === null} onClick={() => guideActive !== null && removeGuide(guideActive)}>
              {t('고른 선 지우기', 'Delete line')}
            </Button>
            <Button size="s" variant="ghost" disabled={guides.length === 0} onClick={clearGuides}>
              {t('모두 지우기', 'Clear all')}
            </Button>
          </div>
        </div>
      )}

      <div className="crop-actions">
        <Button
          variant="ghost"
          disabled={!ready || (!changed && guides.length === 0)}
          onClick={() => {
            clearGuides()
            resetCrop()
          }}
        >
          {t('처음으로', 'Reset')}
        </Button>
        <span className="crop-actions-gap" />
        <Button onClick={cancelCrop}>{t('취소', 'Cancel')}</Button>
        <Button variant="primary" onClick={applyCrop}>
          {t('적용', 'Apply')}
        </Button>
      </div>
    </div>
  )
}
