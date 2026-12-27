// 「조정」 탭 — 임시 부품(2차에서 채운다). 이 파일 이름 · 내보내는 이름(AdjustPanel)은 그대로 둔다.
//
// props: 없음
// 구역(위에서 아래로): 기본 톤(profile.base) · 화이트밸런스 · 밝기 · 존재감 · 곡선 · 색상별(HSL) · 색 보정 · 흑백 · 세부 · 효과(그레인 · 비네팅 · 페이드 · 번짐)
// 읽기   useValue(path) · useParams() · useDoc()(meta.asShotKelvin · linearSource) · useStats()
// 쓰기   <ParamSlider path="light.exposure" label="…" />             — 범위는 SLIDERS, 끄는 중 setValue, 놓으면 commit
//        <ParamSection id="adj-light" title="…" paths={['light']}>   — 바뀜 점 · 구역 처음으로 · 눈(setEnabled) 이 paths 를 따라간다
//        곡선 · 바퀴처럼 손수 만드는 조작: 끄는 중 editor().setValue(path, v) 또는 update(fn), 놓으면 editor().commit(label)
//        스포이드: editor().setTool('wbpick')(overlays/WbPickOverlay.tsx 가 받는다)
//        색온도 K 표시: core/color 의 kelvinForTemp(meta.asShotKelvin, temp)
// 부품   kit 의 ParamSlider(track 으로 색 띠) · ParamSection · Tabs(variant="pill"), styles/panels.css
import { editor, useEditor } from '../../state'
import { t } from '../i18n'
import { IconButton, ParamSection, ParamSlider } from '../kit'

const TEMP_TRACK = 'linear-gradient(to right, #4a7fd6, #c9c9cf, #e8b04a)'
const TINT_TRACK = 'linear-gradient(to right, #56b36a, #c9c9cf, #c964c0)'

export function AdjustPanel() {
  const picking = useEditor((s) => s.tool === 'wbpick')
  return (
    <div>
      <ParamSection
        id="adj-wb"
        title={t('화이트밸런스', 'White balance')}
        paths={['wb']}
        aside={<IconButton icon="dropper" size="s" label={t('흰색 고르기', 'Pick white')} shortcut="W" pressed={picking} onClick={() => editor().setTool(picking ? 'none' : 'wbpick')} />}
      >
        <ParamSlider path="wb.temp" label={t('색온도', 'Temp')} track={TEMP_TRACK} />
        <ParamSlider path="wb.tint" label={t('색조', 'Tint')} track={TINT_TRACK} />
      </ParamSection>
      <ParamSection id="adj-light" title={t('밝기', 'Light')} paths={['light']}>
        <ParamSlider path="light.exposure" label={t('노출', 'Exposure')} />
        <ParamSlider path="light.contrast" label={t('대비', 'Contrast')} />
        <ParamSlider path="light.highlights" label={t('하이라이트', 'Highlights')} />
        <ParamSlider path="light.shadows" label={t('섀도', 'Shadows')} />
        <ParamSlider path="light.whites" label={t('화이트', 'Whites')} />
        <ParamSlider path="light.blacks" label={t('블랙', 'Blacks')} />
      </ParamSection>
      <ParamSection id="adj-presence" title={t('존재감', 'Presence')} paths={['presence']}>
        <ParamSlider path="presence.texture" label={t('잔결', 'Texture')} />
        <ParamSlider path="presence.clarity" label={t('명료도', 'Clarity')} />
        <ParamSlider path="presence.dehaze" label={t('디헤이즈', 'Dehaze')} />
        <ParamSlider path="presence.vibrance" label={t('생동감', 'Vibrance')} />
        <ParamSlider path="presence.saturation" label={t('채도', 'Saturation')} />
      </ParamSection>
      <ParamSection id="adj-detail" title={t('세부', 'Detail')} paths={['detail']} defaultCollapsed>
        <ParamSlider path="detail.sharpen" label={t('선명하게', 'Sharpen')} />
        <ParamSlider path="detail.noise" label={t('노이즈 줄이기', 'Noise')} />
        <ParamSlider path="detail.colorNoise" label={t('색 노이즈', 'Color noise')} />
      </ParamSection>
      <ParamSection id="adj-effects" title={t('효과', 'Effects')} paths={['effects']} defaultCollapsed>
        <ParamSlider path="effects.grain" label={t('그레인', 'Grain')} />
        <ParamSlider path="effects.vignette" label={t('비네팅', 'Vignette')} />
        <ParamSlider path="effects.fade" label={t('페이드', 'Fade')} />
        <ParamSlider path="effects.glow" label={t('번짐', 'Glow')} />
      </ParamSection>
    </div>
  )
}
