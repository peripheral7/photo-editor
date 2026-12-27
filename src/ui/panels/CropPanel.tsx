// 「자르기」 탭 — 임시 부품(2차에서 채운다). 이 파일 이름 · 내보내는 이름(CropPanel)은 그대로 둔다.
//
// props: 없음. 이 탭이 보이는 동안 도구는 'crop'(스토어가 맞춘다) → 보기 창은 그림 전체를 보여 주고 overlays/CropOverlay.tsx 가 틀을 그린다
// 읽기   useValue<Geometry>('geometry') · useSourceSize() · core/geometry 의 orientedSize · aspectValue · maxCrop · fitCrop · cropInside · isFullCrop
// 쓰기   editor().rotate90(1 | -1) · editor().flip('h' | 'v')                         — 바로 기록
//        <ParamSlider path="geometry.straighten" />  — 기울임을 바꾸면 틀을 fitCrop 으로 그림 안에 넣어야 한다:
//          editor().update((p) => ({ ...p, geometry: { ...g, straighten, crop: fitCrop(g.crop, W, H, straighten) } })) → 놓으면 commit
//        비율: editor().update(geometry.aspect + maxCrop/맞춘 틀) → commit
//        처음으로: editor().resetPaths(['geometry'])     끝내기: editor().setTool('none')(끄는 중 값은 스토어가 기록한다)
// 부품   kit 의 Button · IconButton · Tabs(variant="pill") · Slider
import { fitCrop, orientedSize } from '../../core/geometry'
import { sliderSpec, editor, useChanged, useSourceSize, useValue } from '../../state'
import { t } from '../i18n'
import { Button, IconButton, Slider } from '../kit'

export function CropPanel() {
  const straighten = useValue<number>('geometry.straighten')
  const src = useSourceSize()
  const changed = useChanged(['geometry'])
  const spec = sliderSpec('geometry.straighten')
  const setStraighten = (deg: number): void => {
    editor().update((p) => {
      const o = orientedSize(p.geometry, Math.max(1, src.width), Math.max(1, src.height))
      return { ...p, geometry: { ...p.geometry, straighten: deg, crop: fitCrop(p.geometry.crop, o.width, o.height, deg) } }
    })
  }
  return (
    <div className="panel-pad">
      <div className="panel-row">
        <IconButton icon="rotateCcw" label={t('왼쪽으로 돌리기', 'Rotate left')} onClick={() => editor().rotate90(-1)} />
        <IconButton icon="rotateCw" label={t('오른쪽으로 돌리기', 'Rotate right')} onClick={() => editor().rotate90(1)} />
        <IconButton icon="flipH" label={t('좌우 뒤집기', 'Flip horizontal')} onClick={() => editor().flip('h')} />
        <IconButton icon="flipV" label={t('상하 뒤집기', 'Flip vertical')} onClick={() => editor().flip('v')} />
      </div>
      <Slider
        label={t('기울임', 'Straighten')}
        value={straighten}
        min={spec.min}
        max={spec.max}
        step={spec.step}
        def={spec.def}
        format={(v) => `${v.toFixed(1)}°`}
        onChange={setStraighten}
        onCommit={() => editor().commit(t('기울임', 'Straighten'))}
      />
      <div className="panel-row panel-row-end">
        <Button variant="ghost" disabled={!changed} onClick={() => editor().resetPaths(['geometry'], t('자르기 처음으로', 'Reset crop'))}>
          {t('처음으로', 'Reset')}
        </Button>
        <Button onClick={() => editor().setTool('none')}>{t('완료', 'Done')}</Button>
      </div>
    </div>
  )
}
