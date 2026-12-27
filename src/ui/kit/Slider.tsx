// 슬라이더 한 줄: 이름 · 띠 · 값. 끄는 동안 onChange, 놓으면 onCommit.
// 더블클릭 = 처음 값, 값 칸에 숫자 입력, 화살표(Shift = 10걸음) · Home · End.
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { editor, sliderSpec, useBaseValue, useEditor, useValue, type Label } from '../../state'
import { fmtNum, t } from '../i18n'

export interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  /** 더블클릭으로 돌아갈 값(기본: 0 이 범위 안이면 0, 아니면 min) */
  def?: number
  /** 채움이 시작하는 값(기본 def) */
  origin?: number
  onChange: (v: number) => void
  onCommit?: (v: number) => void
  /** 값 글 모양(기본: step 의 소수 자리) */
  format?: (v: number) => string
  /** 띠 배경(CSS background). 주면 채움 대신 색 띠를 보여 준다 — 색온도 · 색상 등 */
  track?: string
  disabled?: boolean
  /** 이름 칸 숨김(읽어 주는 글로만) */
  hideLabel?: boolean
}

const KEY_COMMIT_DELAY = 350

const decimals = (step: number): number => {
  const s = String(step)
  const i = s.indexOf('.')
  return i < 0 ? 0 : s.length - i - 1
}

export function Slider({ label, value, min, max, step = 1, def, origin, onChange, onCommit, format, track, disabled, hideLabel }: SliderProps) {
  const id = useId()
  const base = def ?? (min <= 0 && max >= 0 ? 0 : min)
  const from = origin ?? base
  const digits = decimals(step)
  const show = format ?? ((v: number) => fmtNum(v, digits))
  const [text, setText] = useState<string | null>(null)
  const rangeRef = useRef<HTMLInputElement>(null)
  // 고치는 중인 글(없으면 null)
  const typed = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<number | null>(null)
  const live = useRef({ onCommit, value })
  live.current = { onCommit, value }

  const snap = (v: number): number => {
    const c = Math.min(max, Math.max(min, v))
    return Number((Math.round((c - min) / step) * step + min).toFixed(Math.max(digits, 6)))
  }

  const flush = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (pending.current === null) return
    const v = pending.current
    pending.current = null
    live.current.onCommit?.(v)
  }

  const commitSoon = (v: number, delay: number): void => {
    pending.current = v
    if (timer.current) clearTimeout(timer.current)
    if (delay === 0) flush()
    else timer.current = setTimeout(flush, delay)
  }

  // 놓을 때(change) 기록. 키보드는 연달아 누르는 동안 한 칸으로 묶는다
  useEffect(() => {
    const el = rangeRef.current
    if (!el) return
    let byKey = false
    const onKey = (): void => {
      byKey = true
    }
    const onPointer = (): void => {
      byKey = false
    }
    const onNativeChange = (): void => commitSoon(Number(el.value), byKey ? KEY_COMMIT_DELAY : 0)
    el.addEventListener('keydown', onKey)
    el.addEventListener('pointerdown', onPointer)
    el.addEventListener('change', onNativeChange)
    return () => {
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('pointerdown', onPointer)
      el.removeEventListener('change', onNativeChange)
      flush()
    }
    // 한 번만
  }, [])

  const set = (v: number, commit: boolean): void => {
    const next = snap(v)
    if (next !== value) onChange(next)
    if (commit) commitSoon(next, 0)
  }

  const reset = (): void => {
    if (disabled) return
    set(base, true)
  }

  const onRangeKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (!e.shiftKey) return
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (dir === 0) return
    e.preventDefault()
    const next = snap(value + dir * step * 10)
    if (next !== value) onChange(next)
    commitSoon(next, KEY_COMMIT_DELAY)
  }

  const acceptText = (): void => {
    const raw = typed.current
    typed.current = null
    if (raw === null) return
    const n = Number(raw.replace(',', '.').replace(/[^\d.+-]/g, ''))
    setText(null)
    if (raw.trim() !== '' && Number.isFinite(n)) set(n, true)
  }

  const typeText = (v: string | null): void => {
    typed.current = v
    setText(v)
  }

  const onTextKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      acceptText()
      // 글 칸을 떠난다 — 실행 취소 · 단축키가 바로 듣게
      rangeRef.current?.focus()
    } else if (e.key === 'Escape') {
      typeText(null)
      rangeRef.current?.focus()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      typeText(null)
      const next = snap(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))
      if (next !== value) onChange(next)
      commitSoon(next, KEY_COMMIT_DELAY)
    }
  }

  const span = max - min || 1
  const style = { '--p': (value - min) / span, '--o': (Math.min(max, Math.max(min, from)) - min) / span, ...(track ? { '--track-bg': track } : {}) } as CSSProperties

  return (
    <div className="slider" data-disabled={disabled || undefined} data-band={track ? '' : undefined} data-changed={value !== base || undefined}>
      {!hideLabel && (
        <label className="slider-label" htmlFor={id} onDoubleClick={reset} title={label}>
          {label}
        </label>
      )}
      <input
        ref={rangeRef}
        id={id}
        className="slider-range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={style}
        aria-label={hideLabel ? label : undefined}
        aria-valuetext={show(value)}
        onChange={(e) => set(Number(e.currentTarget.value), false)}
        onDoubleClick={reset}
        onKeyDown={onRangeKey}
      />
      <input
        className="slider-value num"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        aria-label={t(`${label} 값`, `${label} value`)}
        value={text ?? show(value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => typeText(e.currentTarget.value)}
        onBlur={acceptText}
        onKeyDown={onTextKey}
      />
    </div>
  )
}

export interface ParamSliderProps {
  /** 편집값 경로. 범위 · 걸음 · 기본값은 SLIDERS 에서 찾는다. 예: 'light.exposure' · 'hsl.sat.3' · 'masks.0.adj.exposure' */
  path: string
  label: string
  /** 기록에 남길 이름(기본 label) */
  history?: Label
  /** 채움이 시작하는 값(기본 SLIDERS 기본값) */
  origin?: number
  track?: string
  format?: (v: number) => string
  disabled?: boolean
  hideLabel?: boolean
}

/** 스토어에 바로 묶인 슬라이더: 끄는 동안 setValue, 놓으면 commit. 더블클릭 = 그 문서의 처음 값 */
export function ParamSlider({ path, label, history, origin, ...rest }: ParamSliderProps) {
  const spec = sliderSpec(path)
  const value = useValue<number | undefined>(path)
  const base = useBaseValue(path, spec.def)
  const hasDoc = useEditor((s) => s.currentId !== null)
  return (
    <Slider
      label={label}
      value={typeof value === 'number' ? value : spec.def}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      def={base}
      origin={origin ?? spec.def}
      onChange={(v) => editor().setValue(path, v)}
      onCommit={() => editor().commit(history ?? label)}
      disabled={rest.disabled ?? !hasDoc}
      track={rest.track}
      format={rest.format}
      hideLabel={rest.hideLabel}
    />
  )
}
