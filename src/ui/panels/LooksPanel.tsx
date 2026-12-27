// 「필터」 탭 — 임시 부품(2차에서 채운다). 이 파일 이름 · 내보내는 이름(LooksPanel)은 그대로 둔다.
//
// props: 없음
// 읽기   modules.LOOKS · modules.LOOK_GROUPS · modules.getLook(id) · useValue<string | null>('look.id') · useValue('look.strength')
//        useEditor((s) => s.luts)(불러온 .cube 목록) · useValue<string | null>('lut.id')
// 쓰기   editor().setLook(id | null, strength?)                   — 누르면 바로 걸고 기록
//        <ParamSlider path="look.strength" /> · <ParamSlider path="lut.strength" />
//        editor().addLutFile(file)(pickFiles({ accept: '.cube', onPick })) · editor().removeLut(id) · editor().setValue('lut.id', id, { commit: true })
// 미리보기  r = editor().getRenderer(); r.renderThumb(modules.resolveParams({ ...exportParams(), look: { id, strength: 100 } }, { linearSource }), 96)
//        → ImageData 를 작은 캔버스에 putImageData. useEditor((s) => s.imageRev) 가 바뀔 때와 look 을 뺀 편집값이 바뀔 때 다시(한 프레임에 몇 장씩 나눠서)
// 부품   kit 의 Tabs(variant="pill") · ParamSlider, styles/panels.css 의 .panel-pad · .choice-grid · .choice · .panel-group-title
import { editor, modules, useValue } from '../../state'
import { t, tx } from '../i18n'
import { ParamSlider } from '../kit'

export function LooksPanel() {
  const lookId = useValue<string | null>('look.id')
  return (
    <div className="panel-pad">
      <ParamSlider path="look.strength" label={t('세기', 'Amount')} disabled={!lookId} />
      {modules.LOOK_GROUPS.map((g) => (
        <section key={g.id}>
          <h2 className="panel-group-title">{tx(g.name)}</h2>
          <div className="choice-grid">
            {modules.LOOKS.filter((l) => l.group === g.id).map((l) => (
              <button key={l.id} type="button" className="choice" aria-pressed={lookId === l.id} title={l.desc ? tx(l.desc) : undefined} onClick={() => editor().setLook(lookId === l.id ? null : l.id, undefined, { label: tx(l.name) })}>
                {tx(l.name)}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
