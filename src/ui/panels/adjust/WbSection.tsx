// 화이트밸런스: 색온도 · 색조 · 스포이드 · 자동 · (RAW) 켈빈과 프리셋
import { useState } from 'react'
import { kelvinForTemp, tempForKelvin } from '../../../core/color'
import { editor, modules, useEditor, useValue } from '../../../state'
import { t } from '../../i18n'
import { Button, IconButton, Menu, ParamSection, type MenuItem } from '../../kit'
import { AdjSlider, TEMP_TRACK, TINT_TRACK, currentDoc } from './common'

// 촬영 그대로(null) + 광원별 색온도(K)
const WB_PRESETS: { id: string; ko: string; en: string; kelvin: number | null }[] = [
  { id: 'asshot', ko: '촬영 그대로', en: 'As shot', kelvin: null },
  { id: 'daylight', ko: '주광', en: 'Daylight', kelvin: 5500 },
  { id: 'cloudy', ko: '흐림', en: 'Cloudy', kelvin: 6500 },
  { id: 'shade', ko: '그늘', en: 'Shade', kelvin: 7500 },
  { id: 'tungsten', ko: '텅스텐', en: 'Tungsten', kelvin: 2850 },
  { id: 'fluorescent', ko: '형광등', en: 'Fluorescent', kelvin: 3800 },
  { id: 'flash', ko: '플래시', en: 'Flash', kelvin: 5500 },
]
const KELVIN_MIN = 1500
const KELVIN_MAX = 50000
const KELVIN_ROUND = 10

// 켈빈이 그대로 보이게 소수 둘째 자리까지
const tempFor = (asShot: number, kelvin: number): number => Math.round(tempForKelvin(asShot, kelvin) * 100) / 100
const presetTemp = (asShot: number, kelvin: number | null): number => (kelvin === null ? 0 : tempFor(asShot, kelvin))

function KelvinField({ asShot }: { asShot: number }) {
  const temp = useValue<number>('wb.temp')
  const [text, setText] = useState<string | null>(null)
  const kelvin = Math.round(kelvinForTemp(asShot, temp) / KELVIN_ROUND) * KELVIN_ROUND
  const accept = (): void => {
    if (text === null) return
    const n = Number(text.replace(/[^\d.]/g, ''))
    setText(null)
    if (text.trim() === '' || !Number.isFinite(n) || n < KELVIN_MIN || n > KELVIN_MAX) return
    editor().setValue('wb.temp', tempFor(asShot, n), { commit: true, label: t('색온도', 'Temp') })
  }
  return (
    <label className="adj-kelvin">
      <input
        className="adj-num num"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        aria-label={t('색온도(K)', 'Temperature (K)')}
        value={text ?? String(kelvin)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={accept}
        onKeyDown={(e) => {
          if (e.key === 'Enter') accept()
          else if (e.key === 'Escape') setText(null)
        }}
      />
      <span className="adj-unit">K</span>
    </label>
  )
}

function KelvinRow({ asShot }: { asShot: number }) {
  const temp = useValue<number>('wb.temp')
  const tint = useValue<number>('wb.tint')
  const current = tint === 0 ? WB_PRESETS.find((x) => presetTemp(asShot, x.kelvin) === temp) : undefined
  const items: MenuItem[] = WB_PRESETS.map((x) => ({
    id: x.id,
    label: t(x.ko, x.en),
    shortcut: `${x.kelvin ?? Math.round(asShot / KELVIN_ROUND) * KELVIN_ROUND}K`,
    checked: current?.id === x.id,
    onSelect: () => {
      editor().update((p) => ({ ...p, wb: { temp: presetTemp(asShot, x.kelvin), tint: 0 } }))
      editor().commit(t(x.ko, x.en))
    },
  }))
  return (
    <div className="adj-wb-row">
      <Menu className="adj-wb-preset" icon="preset" label={t('광원 고르기', 'Light source')} text={current ? t(current.ko, current.en) : t('직접 맞춤', 'Custom')} items={items} />
      <KelvinField asShot={asShot} />
    </div>
  )
}

export function AutoButton({ kind }: { kind: 'wb' | 'tone' }) {
  const ready = useEditor((s) => !!currentDoc(s)?.stats)
  const label = kind === 'wb' ? t('화이트밸런스 자동', 'Auto white balance') : t('빛 자동', 'Auto light')
  return (
    <Button
      size="s"
      variant="ghost"
      className="adj-auto"
      disabled={!ready}
      aria-label={label}
      onClick={() => {
        const stats = editor().current()?.stats
        if (!stats) return
        editor().applyTone(kind === 'wb' ? modules.autoWb(stats) : modules.autoTone(stats), { commit: true, label })
      }}
    >
      {t('자동', 'Auto')}
    </Button>
  )
}

export function WbSection() {
  const picking = useEditor((s) => s.tool === 'wbpick')
  // RAW 이고 촬영 색온도를 알 때만 켈빈
  const asShot = useEditor((s) => {
    const d = currentDoc(s)
    return d && d.kind === 'raw' && d.linearSource ? (d.meta?.asShotKelvin ?? null) : null
  })
  return (
    <ParamSection
      id="adj-wb"
      title={t('화이트밸런스', 'White balance')}
      paths={['wb']}
      aside={
        <>
          <AutoButton kind="wb" />
          <IconButton icon="dropper" size="s" label={t('흰색 고르기', 'Pick white')} shortcut="W" pressed={picking} onClick={() => editor().setTool(picking ? 'none' : 'wbpick')} />
        </>
      }
    >
      {asShot !== null && <KelvinRow asShot={asShot} />}
      <AdjSlider path="wb.temp" label={t('색온도', 'Temp')} track={TEMP_TRACK} />
      <AdjSlider path="wb.tint" label={t('색조', 'Tint')} track={TINT_TRACK} />
    </ParamSection>
  )
}
