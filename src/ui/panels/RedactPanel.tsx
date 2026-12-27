// 「부분」 탭의 「가리기」 칸 — 보기 창의 네모는 overlays/RedactOverlay.tsx. props 없음.
//
// 네모 그리기 · 표시만/가린 모습 · 방식(메우기 · 모델로 메우기 · 흐림 · 모자이크 · 단색) · 목록(고르기 · 켜고 끄기 · 지우기).
// 모델은 「모델 받기」를 눌러야 내려받는다(진행률 · 취소). 값은 편집값 params.redact.
import { MAX_REDACT, type RedactColor, type RedactItem, type RedactMode } from '../../core/types'
import { useImageReady, useValue } from '../../state'
import { MODEL_MB, redact, useRedact } from '../../redact/session'
import { MODEL_SPEC, inferSeconds } from '../../redact/spec'
import { fmtNum, t } from '../i18n'
import { Button, IconButton, Slider, Tabs, type TabItem } from '../kit'
import '../../styles/export.css'
import '../../styles/redact.css'

const MB = 1_000_000

const modeName = (m: RedactMode): string =>
  m === 'fill' ? t('메우기', 'Fill') : m === 'model' ? t('모델', 'Model') : m === 'blur' ? t('흐림', 'Blur') : m === 'mosaic' ? t('모자이크', 'Mosaic') : t('단색', 'Solid')

function ModelBox() {
  const model = useRedact((s) => s.model)
  if (model.state === 'loading') {
    const known = model.total > 0
    return (
      <div className="redact-model" role="status">
        <p className="panel-hint num">
          {model.stage === 'session'
            ? t('모델을 준비하고 있어요…', 'Preparing the model…')
            : known
              ? t(`모델 받는 중 ${fmtNum(model.loaded / MB, 0)} / ${fmtNum(model.total / MB, 0)}MB`, `Downloading ${fmtNum(model.loaded / MB, 0)} / ${fmtNum(model.total / MB, 0)}MB`)
              : t('모델을 찾고 있어요…', 'Looking for the model…')}
        </p>
        <div className="redact-model-row">
          <progress className="xp-bar" max={1} value={model.stage === 'session' ? 1 : known ? model.loaded / model.total : 0} />
          {model.stage === 'download' && known && (
            <Button size="s" onClick={() => redact.cancelModel()}>
              {t('취소', 'Cancel')}
            </Button>
          )}
        </div>
      </div>
    )
  }
  if (model.state === 'ready') {
    const sec = inferSeconds(model.backend, model.threads)
    const name = model.backend === 'webgpu' ? 'WebGPU' : 'WASM'
    return (
      <p className="panel-hint">
        {sec === null
          ? t(`모델을 쓰고 있어요(${name}). 먼저 모델 없이 메우고 한 곳씩 바꿔요.`, `Model ready (${name}). Areas are filled plainly first, then redone one by one.`)
          : t(`모델을 쓰고 있어요(${name}). 먼저 모델 없이 메우고, 한 곳씩 ${sec}초쯤 걸려 바꿔요.`, `Model ready (${name}). Areas are filled plainly first, then redone one by one, about ${sec} s each.`)}
      </p>
    )
  }
  return (
    <div className="redact-model">
      <p className="panel-hint">
        {model.state === 'error' ? t('모델 없이 메웠어요. 다시 받아 볼 수 있어요.', 'Filled without the model. You can try again.') : t('주변을 보고 그려 넣는 모델이에요. 지금은 모델 없이 메워요.', 'A model that paints in the background. Filling without it for now.')}
      </p>
      <p className="panel-hint">{t(MODEL_SPEC.note.ko, MODEL_SPEC.note.en)}</p>
      <Button icon="export" onClick={() => redact.downloadModel()}>
        {t(`모델 받기 ${MODEL_MB}MB`, `Get model ${MODEL_MB}MB`)}
      </Button>
    </div>
  )
}

export function RedactPanel() {
  const items = useValue<RedactItem[] | undefined>('redact') ?? []
  const ready = useImageReady()
  const activeId = useRedact((s) => s.activeId)
  const drawing = useRedact((s) => s.drawing)
  const marksOnly = useRedact((s) => s.marksOnly)
  const nextMode = useRedact((s) => s.mode)
  const busy = useRedact((s) => s.busy)
  const wide = useRedact((s) => s.wide)
  const failed = useRedact((s) => s.failed)
  const active = items.find((x) => x.id === activeId) ?? null
  const mode = active ? active.mode : nextMode
  const full = items.length >= MAX_REDACT

  const views: TabItem<'marks' | 'covered'>[] = [
    { id: 'marks', label: t('표시만', 'Marks') },
    { id: 'covered', label: t('가린 모습', 'Covered') },
  ]
  const modes: TabItem<RedactMode>[] = (['fill', 'model', 'blur', 'mosaic', 'solid'] as const).map((id) => ({ id, label: modeName(id) }))
  const colors: TabItem<RedactColor>[] = [
    { id: 'black', label: t('검정', 'Black') },
    { id: 'white', label: t('흰색', 'White') },
    { id: 'around', label: t('주변 색', 'Nearby') },
  ]

  return (
    <div className="panel-pad redact-panel">
      <div className="mask-add">
        <Button icon="plus" pressed={drawing} disabled={!ready || full} onClick={() => redact.setDrawing(!drawing)}>
          {t('네모 그리기', 'Draw box')}
        </Button>
        <span className="mask-add-gap" />
        {busy > 0 && (
          <span className="panel-hint" role="status">
            {t('가리는 중…', 'Covering…')}
          </span>
        )}
      </div>
      {items.length === 0 && <p className="panel-hint">{t('간판이나 번호판처럼 가릴 곳을 사진 위에서 끌어 표시해요.', 'Drag on the photo to mark what to cover, like a sign or a plate.')}</p>}
      {full && <p className="panel-hint">{t(`${MAX_REDACT}개까지 표시할 수 있어요.`, `You can mark up to ${MAX_REDACT}.`)}</p>}
      {items.length > 0 && <Tabs items={views} value={marksOnly ? 'marks' : 'covered'} onChange={(id) => redact.setMarksOnly(id === 'marks')} label={t('보기', 'View')} variant="pill" />}
      <p className="panel-group-title">{active ? t(`가릴 곳 ${items.indexOf(active) + 1} 방식`, `Cover ${items.indexOf(active) + 1} style`) : t('새 네모 방식', 'Style for new boxes')}</p>
      <Tabs items={modes} value={mode} onChange={(id) => redact.setMode(id)} label={t('가리는 방식', 'Cover style')} variant="pill" />
      {mode === 'fill' && <p className="panel-hint">{t('지우고 주변 색으로 메워요. 작은 간판에 좋아요.', 'Erases and fills from the surroundings. Best for small signs.')}</p>}
      {mode === 'model' && <ModelBox />}
      {active && (mode === 'blur' || mode === 'mosaic') && (
        <Slider label={t('세기', 'Strength')} value={active.strength} min={0} max={100} def={50} onChange={(v) => redact.update(active.id, { strength: v })} onCommit={(v) => redact.update(active.id, { strength: v }, { commit: true })} />
      )}
      {active && mode === 'solid' && <Tabs items={colors} value={active.color} onChange={(id) => redact.setColor(id)} label={t('색', 'Color')} variant="pill" />}
      {items.length > 0 && (
        <ul className="panel-list">
          {items.map((m, i) => {
            const label = t(`가릴 곳 ${i + 1}`, `Cover ${i + 1}`)
            return (
              <li key={m.id} className="panel-list-item" data-current={m.id === activeId || undefined} data-off={!m.on || undefined}>
                <button type="button" className="panel-list-pick" aria-pressed={m.id === activeId} onClick={() => redact.setActive(m.id === activeId ? null : m.id)}>
                  <span className="redact-num num">{i + 1}</span>
                  {modeName(m.mode)}
                  {failed[m.id] ? <span className="redact-note" data-kind="error">{t('너무 넓어요', 'Too large')}</span> : wide[m.id] && m.on ? <span className="redact-note">{t('넓음', 'Wide')}</span> : null}
                </button>
                <IconButton
                  icon={m.on ? 'eye' : 'eyeOff'}
                  size="s"
                  label={m.on ? t(`${label} 끄기`, `Turn off ${label}`) : t(`${label} 켜기`, `Turn on ${label}`)}
                  pressed={!m.on}
                  onClick={() => redact.update(m.id, { on: !m.on }, { commit: true, label: m.on ? { ko: '가리기 끄기', en: 'Turn off cover' } : { ko: '가리기 켜기', en: 'Turn on cover' } })}
                />
                <IconButton icon="trash" size="s" label={t(`${label} 지우기`, `Remove ${label}`)} onClick={() => redact.remove(m.id)} />
              </li>
            )
          })}
        </ul>
      )}
      {items.some((m) => m.on && wide[m.id]) && <p className="panel-hint">{t('넓은 곳은 뿌옇게 될 수 있어요.', 'Large areas may look hazy.')}</p>}
      {items.length > 0 && <p className="panel-hint">{t('내보낸 파일에서는 가린 곳을 되살릴 수 없어요.', 'Covered areas cannot be recovered from exported files.')}</p>}
    </div>
  )
}
