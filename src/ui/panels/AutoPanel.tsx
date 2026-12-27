// 「자동」 탭 — 임시 부품(2차에서 채운다). 이 파일 이름 · 내보내는 이름(AutoPanel)은 그대로 둔다.
//
// props: 없음(스토어에서 읽는다)
// 읽기   modules.AUTO_CONCEPTS(컨셉 목록) · useDoc()?.auto({ concept, strength }) · useStats()(null = 아직 분석 중) · useImageReady()
// 쓰기   editor().applyAuto(conceptId | null, strength?, { commit })  — 끄는 중에는 { commit: false }, 놓으면 editor().commit(label)
//        modules.autoTone(stats) · modules.autoWb(stats) → editor().applyTone(patch, { commit: true, label })
// 미리보기  editor().getRenderer()?.renderThumb(modules.resolveParams(값, { linearSource }), 긴 변) → ImageData.
//        useEditor((s) => s.imageRev) 가 바뀌면 다시 그린다
// 부품   kit 의 Slider · Button · Section, styles/panels.css 의 .panel-pad · .choice-grid · .choice · .panel-hint
import { editor, modules, useDoc, useImageReady, useStats } from '../../state'
import { t, tx } from '../i18n'
import { Button, Slider } from '../kit'

export function AutoPanel() {
  const doc = useDoc()
  const stats = useStats()
  const ready = useImageReady()
  const auto = doc?.auto
  const usable = ready && stats !== null
  return (
    <div className="panel-pad">
      <div className="choice-grid">
        {modules.AUTO_CONCEPTS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="choice"
            aria-pressed={auto?.concept === c.id}
            disabled={!usable}
            title={tx(c.desc)}
            onClick={() => editor().applyAuto(auto?.concept === c.id ? null : c.id, auto?.strength, { label: tx(c.name) })}
          >
            {tx(c.name)}
          </button>
        ))}
      </div>
      <Slider
        label={t('세기', 'Amount')}
        value={auto?.strength ?? 100}
        min={0}
        max={150}
        def={100}
        origin={0}
        disabled={!usable || !auto?.concept}
        onChange={(v) => editor().applyAuto(auto?.concept ?? null, v, { commit: false })}
        onCommit={() => editor().commit(t('자동 세기', 'Auto amount'))}
      />
      <div className="panel-row">
        <Button size="s" disabled={!usable} onClick={() => stats && editor().applyTone(modules.autoTone(stats), { commit: true, label: t('자동 밝기', 'Auto tone') })}>
          {t('밝기만 자동', 'Auto tone')}
        </Button>
        <Button size="s" disabled={!usable} onClick={() => stats && editor().applyTone(modules.autoWb(stats), { commit: true, label: t('자동 색온도', 'Auto white balance') })}>
          {t('색온도만 자동', 'Auto white balance')}
        </Button>
      </div>
      {ready && !stats && <p className="panel-hint">{t('사진을 살펴보는 중이에요.', 'Looking at the photo.')}</p>}
    </div>
  )
}
