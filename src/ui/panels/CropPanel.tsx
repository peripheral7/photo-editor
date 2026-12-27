// 「자르기」 탭 — 이 탭이 보이는 동안 도구는 'crop'(스토어가 맞춘다). 보기 창의 틀은 overlays/CropOverlay.tsx. props 없음.
//
// 결과 크기 · 비율(자유 · 원본 · 정해 둔 것 · 직접 입력 · 가로↔세로) · 기울임 · 90도 돌리기 · 뒤집기 · 처음으로 · 취소 · 적용.
// 틀 계산과 기록은 overlays/cropSession.ts 의 함수로만 한다(보기 창 틀과 같은 길).
import { useEffect, useState, type KeyboardEvent } from 'react'
import { outputSize } from '../../core/geometry'
import type { Geometry } from '../../core/types'
import { editor, sliderSpec, useChanged, useImageReady, useSourceSize, useValue } from '../../state'
import { fmtNum, t } from '../i18n'
import { Button, IconButton, Slider } from '../kit'
import { applyCrop, cancelCrop, commitCrop, resetCrop, setAspect, straightenTo, swapOrientation } from '../overlays/cropSession'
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

      <Slider
        label={t('기울임', 'Straighten')}
        value={geo.straighten}
        min={spec.min}
        max={spec.max}
        step={spec.step}
        def={spec.def}
        format={(v) => `${fmtNum(v, 1)}°`}
        disabled={!ready}
        onChange={straightenTo}
        onCommit={() => commitCrop('straighten')}
      />
      <div className="crop-tools">
        <IconButton icon="rotateCcw" label={t('왼쪽으로 90도', 'Rotate left 90°')} disabled={!ready} data-crop-enter="" onClick={() => editor().rotate90(-1)} />
        <IconButton icon="rotateCw" label={t('오른쪽으로 90도', 'Rotate right 90°')} disabled={!ready} data-crop-enter="" onClick={() => editor().rotate90(1)} />
        <IconButton icon="flipH" label={t('좌우 뒤집기', 'Flip horizontal')} disabled={!ready} data-crop-enter="" onClick={() => editor().flip('h')} />
        <IconButton icon="flipV" label={t('상하 뒤집기', 'Flip vertical')} disabled={!ready} data-crop-enter="" onClick={() => editor().flip('v')} />
      </div>
      <p className="panel-hint">{t('틀 밖을 끌어도 기울일 수 있어요.', 'You can also drag outside the frame to straighten.')}</p>

      <div className="crop-actions">
        <Button variant="ghost" disabled={!ready || !changed} onClick={resetCrop}>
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
