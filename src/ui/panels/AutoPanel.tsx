// 「자동」 탭 — 컨셉 카드(내 사진으로 그린 미리보기 + 이름 + 한 줄 설명)를 누르면 바로 걸린다.
// 다시 누르면 풀리고, 세기 슬라이더로 양을 정한다. 미리보기 = 지금 편집값(필터 · 자르기 · 부분 보정 포함) 위에 그 컨셉을 얹은 모습.
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { setAt } from '../../core/params'
import type { AutoConcept } from '../../core/types'
import { editor, modules, useChanged, useDoc, useEditor, useImageReady, useStats } from '../../state'
import '../../styles/auto.css'
import { t, tx } from '../i18n'
import { Button, Slider } from '../kit'
import { AUTO_TOGGLE_KEY, applyAuto, autoConceptFor, conceptName, toggleAuto } from './autoSession'
import { GrainRow } from './GrainRow'
import { Preview, previewParams, shownDoc, usePreviews, type PreviewSource } from './previews'

const STRENGTH_MAX = 150
const STRENGTH_DEF = 100

export function AutoPanel() {
  const doc = useDoc()
  const stats = useStats()
  const ready = useImageReady()
  const imageRev = useEditor((s) => s.imageRev)
  const luts = useEditor((s) => s.luts)
  const cropped = useChanged(['geometry'])
  const auto = doc?.auto
  const usable = ready && stats !== null
  const params = doc?.params
  const disabled = doc?.disabled
  const docId = doc?.id

  const suggested = useMemo(() => (stats ? modules.suggestConcept(stats) : null), [stats])
  // 추천 컨셉 맨 앞
  const concepts = useMemo<AutoConcept[]>(() => {
    const all = modules.AUTO_CONCEPTS
    const first = all.find((c) => c.id === suggested)
    return first ? [first, ...all.filter((c) => c !== first)] : all
  }, [suggested])

  // 앞서 건 자동만 걷어 내고 그 컨셉을 얹은 모습. 의존값 = 다시 그릴 때
  const source = useCallback<PreviewSource>(
    (id) => {
      const d = shownDoc()
      if (!d) return null
      let p = d.params
      // 걸려 있는 컨셉은 지금 화면 그대로
      if (d.stats && id !== d.auto.concept) {
        for (const [path, value] of Object.entries(d.auto.before)) p = setAt(p, path, value)
        p = modules.applyPatch(p, modules.autoAdjust(d.stats, id, { strength: d.auto.strength, meta: d.meta ?? undefined, linearSource: d.linearSource }))
      }
      return modules.resolveParams(previewParams(d, p), { linearSource: d.linearSource })
    },
    [docId, ready, imageRev, stats, params, disabled, luts],
  )
  const queue = usePreviews(ready ? source : null, docId)

  // 가로로 넘기는 줄이면 걸려 있는 카드가 보이게
  const gridRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = gridRef.current
    const el = box?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!box || box.scrollWidth <= box.clientWidth) return
    // 순서가 바뀌어도 맨 앞(추천)부터
    if (!el) {
      box.scrollLeft = 0
      return
    }
    const b = box.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    box.scrollLeft += r.left - b.left - (b.width - r.width) / 2
  }, [docId, concepts])

  const pick = (c: AutoConcept): void => {
    applyAuto(auto?.concept === c.id ? null : c.id, auto?.strength, tx(c.name))
  }
  const tone = (kind: 'light' | 'wb'): void => {
    if (!stats) return
    if (kind === 'light') editor().applyTone(modules.autoTone(stats), { commit: true, label: t('자동 밝기', 'Auto tone') })
    else editor().applyTone(modules.autoWb(stats), { commit: true, label: t('자동 색온도', 'Auto white balance') })
  }

  // 자동이 건드리지 않는 것
  const look = modules.getLook(params?.look.id ?? null)
  const kept = [look ? t('필터', 'Look') : null, cropped ? t('자르기', 'Crop') : null, params && params.masks.length > 0 ? t('부분 보정', 'Masks') : null].filter(Boolean)

  return (
    <div className="auto">
      <div className="auto-head">
        <label className="check auto-toggle" data-tip={`${t('자동조정 켜기 · 끄기', 'Turn auto on or off')} (${AUTO_TOGGLE_KEY})`}>
          <input type="checkbox" checked={!!auto?.concept} disabled={!usable} onChange={(e) => toggleAuto(e.currentTarget.checked)} />
          <span>{t('자동조정', 'Auto')}</span>
          <span className="auto-toggle-name">{conceptName(autoConceptFor(doc))}</span>
        </label>
        <Slider
          label={t('세기', 'Amount')}
          value={auto?.strength ?? STRENGTH_DEF}
          min={0}
          max={STRENGTH_MAX}
          def={STRENGTH_DEF}
          origin={0}
          disabled={!usable || !auto?.concept}
          onChange={(v) => applyAuto(auto?.concept ?? null, v, null)}
          onCommit={() => editor().commit(t('자동 세기', 'Auto amount'))}
        />
        <div className="auto-parts">
          <Button size="s" block disabled={!usable} onClick={() => tone('light')}>
            {t('밝기만 자동', 'Auto tone')}
          </Button>
          <Button size="s" block disabled={!usable} onClick={() => tone('wb')}>
            {t('색온도만 자동', 'Auto white balance')}
          </Button>
        </div>
        {ready && !stats && <p className="panel-hint">{t('사진을 살펴보는 중이에요.', 'Looking at the photo.')}</p>}
        {kept.length > 0 && (
          <p className="auto-kept">
            <span>{t('그대로', 'Kept')}</span> {kept.join(' · ')}
          </p>
        )}
      </div>
      <div className="auto-grid" ref={gridRef} role="group" aria-label={t('자동조정 컨셉', 'Auto concepts')}>
        {concepts.map((c) => (
          <button key={c.id} type="button" className="auto-card" aria-pressed={auto?.concept === c.id} disabled={!usable} onClick={() => pick(c)}>
            <span className="auto-card-view">
              <Preview queue={queue} id={c.id} />
              {suggested === c.id && <span className="auto-card-tag">{t('추천', 'Suggested')}</span>}
            </span>
            <span className="auto-card-name">{tx(c.name)}</span>
            <span className="auto-card-desc">{tx(c.desc)}</span>
          </button>
        ))}
      </div>
      <GrainRow />
    </div>
  )
}
