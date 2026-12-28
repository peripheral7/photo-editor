# 사용자가 정한 것

[목차](README.md) · 경위는 [DEVLOG.md](DEVLOG.md) · 구조는 [ARCHITECTURE.md](ARCHITECTURE.md)

여기 적힌 것은 사용자가 직접 말했거나 결과를 보고 고른 것이다. **사용자 확인 없이 바꾸지 않는다.** 「코드」 칸은 2026-12-28(커밋 `5c91817`)에 `grep` 으로 찾은 자리다. 줄 번호는 적지 않았다 — 이름으로 찾는다.

출처 표시: **사용자** = 사용자가 직접 정함 · **총괄** = 사용자의 말을 근거로 개발 총괄이 정함(사용자가 뒤집을 수 있다).

## 1. 처음에 바란 것

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 1-1 | JPG · NEF · HEIF 를 편집한다. NEF 와 비슷한 RAW(CR2 · CR3 · ARW · RAF · DNG · ORF · RW2 …)가 특히 잘 되어야 한다 | 사용자 | `src/decode/formats.ts`(확장자 목록) · `src/decode/raw.ts` · `develop.ts` |
| 1-2 | 세부 조정이 다 있되 **자동조정이 앞에** 나온다. 자동조정은 여러 컨셉으로 | 사용자 | 첫 탭이 자동. 컨셉 13개 `src/auto/concepts.ts`, `AUTO_CONCEPTS` |
| 1-3 | 필터는 흑백까지 여러 테마 | 사용자 | `src/looks/data/*.ts` 48개(흑백 12개 `mono.ts`) |
| 1-4 | 그레인 같은 효과, 자주 쓰는 편집 기능을 편하게 | 사용자 | `EditParams.effects`(`src/core/types.ts`) |
| 1-5 | 가장 뛰어난 프로그램의 원리(비파괴 · 선형 빛 계산 · RAW 여유 · 길잡이 판)와 가장 편한 프로그램의 원리(한 번에 끝나는 자동 + 세기 하나, 내 사진으로 그린 필터 미리보기, 더블클릭 = 처음 값, 길게 누르면 원본)를 따른다 | 사용자 | 순서 `src/engine/glsl/main.ts` · 더블클릭 `src/ui/kit/Slider.tsx` · 길게 누르기 `LONG_PRESS_MS`(`src/ui/Viewport.tsx`) |
| 1-6 | 사진은 기기 밖으로 나가지 않는다(서버 없음) | 총괄(설계 전제) | 바깥 주소는 `MODEL_URL`(`src/redact/session.ts`) 하나뿐. 흐름 시험이 바깥 요청 0건을 잰다 |
| 1-7 | 필터 이름에 상표를 쓰지 않는다 | 총괄 | `tests/looks/looks.test.ts` 「상표를 쓰지 않는다」 |

## 2. 자동조정

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 2-1 | **자동조정은 어두워져도 된다.** 저녁 눈 RAW 에서 「균형」이 중간 밝기를 조금 내리고 대비를 넓힌 결과를 사용자가 더 좋다고 했다. 자동이 이 사진을 어둡게 하는 것을 고치지 않는다 | 사용자 | `TONE.DARKEN_TOP`(`src/auto/constants.ts`) · 지키는 시험 `tests/auto/cases.test.ts`(git 밖 자료가 있을 때만 돈다) |
| 2-2 | **「균형」이 기본** 컨셉이다 | 사용자(2026-12-27) | `DEFAULT_CONCEPT`(`src/auto/concepts.ts`) → `AUTO_DEFAULT_CONCEPT`(`src/ui/panels/autoSession.ts`) |
| 2-3 | 자동조정을 **체크로 켜고 끄며 실시간으로** 확인한다. 끄면 바로 걷히고, 다시 켜면 쓰던 컨셉 · 세기 | 사용자(2026-12-27) | `toggleAuto` · `autoConceptFor`(`autoSession.ts`) · 체크 `AutoPanel.tsx` · 위 띠 `.topbar-auto`(`TopBar.tsx`) |
| 2-4 | 다른 탭에서도 켜고 끌 수 있는 단축키, 위 띠에 늘 보이는 켬/끔 표시 | 총괄(단축키 Q 는 통합 담당이 고름) | `AUTO_TOGGLE_KEY = 'Q'` |
| 2-5 | 새로 연 사진에는 자동 · 필터를 걸지 않는다 | 총괄(「왜 필터가 들어간 것 같냐」에 대한 답) | `noAuto()` · `newDoc`(`src/state/store.ts`), `defaultParams()` 의 `look.id: null` |
| 2-6 | 저녁 · 밤 장면은 과하게 밝히지 않는다(「왜 필터가 들어간 것 같냐」 · 「어둡게 된 게 더 좋아」) | 총괄 | `SCENE.DUSK_*` · `TONE.DUSK_EV_MAX` 0.8 · `DUSK_MID_GAIN` 1.6 · `DUSK_ENDPOINT_LIMIT` 등(`src/auto/constants.ts`), 쓰는 곳 `solveLight`(`adjust.ts`) |
| 2-7 | 자동을 껐다 켜도 손으로 고친 값은 남는다. 「끔」 화면 = 걸기 전 + 손 조정 | 총괄(검토에서 나온 상 등급 문제를 고친 방식) | `applyAuto` · `toggleAuto`(`autoSession.ts`) |

## 3. 그레인

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 3-1 | 노이즈 그레인을 더할 수 있어야 한다. 자동 · 필터 뒤에도 따로 더한다 | 사용자 | `GrainRow.tsx`(자동 · 필터 탭 아래) · 조정 탭 `EffectsSection`(`src/ui/panels/adjust/sections.tsx`) |
| 3-2 | 흑백 알갱이 / 색 알갱이 고르기. 기본은 흑백 | 총괄 | `effects.grainColor`(기본 `false`, `src/core/defaults.ts`) · 셰이더 `src/engine/glsl/effects.ts` · `uGrainColor`(`uniforms.ts`) |
| 3-3 | 자동이 사용자가 더한 그레인을 덮지 않는다 | 총괄 | `userGrain` · `GRAIN_KEYS`(`autoSession.ts`). 자동은 `grainColor` 를 내지 않는다(`src/auto/index.ts` 머리 주석) |

## 4. 자르기 · 원근

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 4-1 | 비율: 자유 · 원본 · 1:1 · 4:5 · 5:4 · 3:2 · 2:3 · 4:3 · 3:4 · 16:9 · 9:16 + 직접 입력, 가로↔세로 | 사용자(확인) | `RATIOS`(`src/ui/panels/CropPanel.tsx`) |
| 4-2 | 각도와 기울임 조절, 자동 기울기 조정, 틸트(원근)도 | 사용자 | `Geometry.straighten` · `vertical` · `horizontal`(`src/core/types.ts`) |
| 4-3 | **자동과 수동 둘 다** | 사용자 | 단추 「자동 반듯하게」 · 「수평만」 + 슬라이더 셋(`CropPanel.tsx`) |
| 4-4 | **순서는 원근 먼저, 그다음 수평**(그림에 원근을 먼저 걸고 그 결과를 돌린다) | 사용자 | `projection()`(`src/core/geometry.ts`): 결과 → 그림 방향으로 `B · Rx(vertical) · Ry(horizontal) · Rz(straighten) · A` |
| 4-5 | **원근 보정은 약하게가 기본.** 다 편 결과(수직 약 16°)를 보고 「너무 심하다」고 했다. 푼 값의 약 1/3, 세로선이 2~5° 남는 정도가 자연스럽다 | 사용자 | `UPRIGHT.GUIDE_PERSP_SHARE` 0.35(`src/auto/upright.ts`) → `GUIDE_STRENGTH_DEFAULT`(`src/ui/overlays/guideSession.ts`) |
| 4-6 | **자동은 기울기 위주 + 원근은 아주 약하게.** 5.5° 도 보고 「더 약하게, 기울기 위주로 보정하는 걸 자동보정으로」 | 사용자 | `UPRIGHT.AUTO_PERSP_SHARE` 0.15 · `AUTO_PERSP_MAX` 3 · `uprightAmount(s, 'auto')` |
| 4-7 | 원근을 바꿀 때 틀은 지금 틀의 중심 · 비율을 지키며 줄인다. 가장 큰 넓이를 찾아 옮기지 않는다(구도 유지) | 사용자 | `shrinkCrop` · `carryCrop`(`src/core/geometry.ts`) · `setPerspective` · `setTilt`(`src/ui/overlays/cropSession.ts`) |
| 4-8 | 자동이 실패하면 「선을 찾지 못했어요. 기준선을 그어 주세요.」로 넘긴다. 사용자가 세로 · 가로 기준선을 그어 맞춘다 | 총괄(실사진에서 자동이 실패해서) | `autoUpright` · `applyGuides` · `GUIDE_MAX` 4(`guideSession.ts`) · `solveGuides`(`upright.ts`) |
| 4-9 | 수직 원근 부호: **양수 = 위로 벌어진 건물(내려다본 사진)을 편다**, 음수 = 위로 좁아진 건물(올려다본 사진)을 편다 | 총괄(처음 주석과 반대였던 것을 구현에 맞춰 바로잡음) | `Geometry.vertical` 주석(`types.ts`) · 시험 `tests/core/perspective.test.ts` |
| 4-10 | 슬라이더 범위: 기울임 ±45°, 원근 ±30°. 저장값 한계는 ±34° | 총괄 | `SLIDERS['geometry.*']`(`src/core/defaults.ts`) · `PERSP_MAX`(`geometry.ts`) |

**정해지지 않은 것**: 「수평만」은 지금 손으로 준 원근을 0 으로 만든다(`uprightAmount(s, 'level')`). 원근은 남기고 기울임만 맞출지 사용자에게 물어야 한다.

## 5. 내보내기

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 5-1 | 형식 고르기: JPEG(품질) · PNG · WebP(품질) · 브라우저가 되면 AVIF. 예상 파일 크기를 보여 준다 | 사용자 | `FORMAT_ORDER`(`src/export/settings.ts`) · `encode.ts` · `estimate.ts` |
| 5-2 | 크기 정하는 법 넷: 원본 · 비율(%) · 절댓값(긴 변 / 짧은 변 / 가로 / 세로 / 메가픽셀) · 고정 화소(채우기 / 안에 맞추기 / 긴 변만) | 사용자 | `sizeMode` · `absKind` · `fit`(`settings.ts`) · 계산 `planSize`(`size.ts`) |
| 5-3 | 결과 화소 크기를 늘 숫자로 보여 준다. 확대는 기본으로 막고 켤 수 있다 | 사용자 | `DEFAULT_SETTINGS.upscale: false` |
| 5-4 | **이전 값 기억**: 마지막에 쓴 형식 · 품질 · 크기 방식 · 숫자 | 사용자 | localStorage `STORE_KEY = 'hyeonsangsil.export'` |
| 5-5 | **자주 쓰는 값**: 이름 붙여 저장 · 고르기 · 지우기. 처음부터 넷(인스타 세로 1080×1350 · 정사각 1080 · 긴 변 1920 · 원본 크기 JPEG 95), 지울 수 있다 | 사용자 | `SEED_FAVORITES` · `makeFavorite`(`settings.ts`) |
| 5-6 | 파일 이름 규칙(원본 이름 + 붙임말), EXIF 유지 여부, 여러 장 한꺼번에 | 사용자 | `name.ts` · `DEFAULT_SETTINGS.suffix` · `keepExif` · `run.ts` |
| 5-7 | **「위치 정보 빼기」는 기본으로 체크, 사용자가 해제할 수 있다.** 해제하면 GPS 가 그대로 들어간다. 지난 값 기억에도 들어간다 | 사용자(2026-12-27) | `DEFAULT_SETTINGS.stripGps: true` · `sanitizeSettings`(옛 저장값은 켬) · `patchExif` · `exifFor` · `hasGps`(`exif.ts`) · 체크 칸 `ExportDialog.tsx` |
| 5-8 | 줄인 크기도 원본 크기로 그린 뒤 줄인다(선명도 유지) | 총괄(검토 상 등급 문제의 고침) | `renderOne` 의 `sharp`(`src/export/render.ts`) · `lanczos.ts` |

## 6. 가리기

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 6-1 | 개인정보가 보일 만한 것은 뭉갠다. **뭉개기 전에 위치를 표시하거나 사용자가 직접 표시**할 수 있어야 한다 | 사용자(2026-12-27) | 네모 그리기 `RedactOverlay.tsx` · 「표시만 \| 가린 모습」 `marksOnly`(`src/redact/session.ts`) |
| 6-2 | **가리기는 메우기가 기본**(「모자이크 말고 자연스럽게」 · 「지우는 원리를 적용해」). 흐림 · 모자이크 · 단색은 고를 수 있는 다른 방식 | 사용자(2026-12-27) | 처음 방식 `mode: 'fill'`(`session.ts` 의 `useRedact`) · `fillPlain`(`ops.ts`) |
| 6-3 | **학습 모델 메우기도 넣는다. 모델은 그 기능을 켤 때에만 내려받고, 받는 동안 진행 표시.** 모델 없는 메우기가 기본으로 남고 모델을 못 받으면 그쪽으로 돌아간다 | 사용자(2026-12-27). 처음에는 「넣지 않는다」였다가 같은 날 바꿨다 | `loadModel(asked)` 의 `cachedOnly: !asked` · `MODEL_URL` · `MODEL_MB`(`session.ts`) · 받기 · 취소 · Cache Storage `model.ts` |
| 6-4 | 막 보간(가장자리 색 잇기) 결과는 별로였다. 학습 모델 결과를 기준으로 삼는다 | 사용자 | `ops.ts` 의 `MODEL_*` 상수 · `modelFinish` |
| 6-5 | **최소 사양 안내**: 컴퓨터에 따라 달라지는 기능은 그 기능을 켜는 자리와 README 에 사양을 적는다. 실제로 잰 값만, 못 잰 것은 못 쟀다고. 브라우저 호환 얘기 말고 실질적인 사양 | 사용자(2026-12-27) | `MODEL_SPEC`(`src/redact/spec.ts`) · README 「모델로 메우기 사양」 |
| 6-6 | **실패한 것은 원인을 적고 다른 방식으로** | 사용자(2026-12-27) | [KNOWN-ISSUES.md](KNOWN-ISSUES.md) 「실패한 시도」 표 |
| 6-7 | 큰 물체는 흐리게 하는 것이 다가 아니다. 그 물체답게 마감한다 | 사용자 | 편집기에는 없다(시제품에서만 해 봄) |
| 6-8 | 가린 것은 내보낸 파일에 되돌릴 수 없게 들어간다. 「표시만」으로 보고 있어도 파일에는 가려진다. 원본 파일은 그대로 | 총괄 | `holdRedact`(`session.ts`) → `renderOne`(`src/export/render.ts`) |
| 6-9 | 계산한 결과는 탭이 열려 있는 동안만 기억한다. 브라우저 저장소(IndexedDB)에 남기지 않는다 | 총괄(가린 자리 둘레의 원본 화소가 남게 되어 **사용자 결정이 필요**하다고 보고 미룸) | `CACHE_MAX` · `CACHE_BYTES`(`session.ts`) |

**정해지지 않은 것**: 간판 · 글자 · 번호판을 자동으로 찾아 표시하는 기능(글자 검출 모델이 필요)을 넣을지는 사용자에게 묻기로 하고 넣지 않았다.

## 7. 저장소 · 배포

| # | 정한 것 | 출처 | 코드 |
|---|---|---|---|
| 7-1 | 사용자의 사진은 저장소의 추적되는 폴더에 넣지 않는다. 화소를 시험 자료로 새로 저장하지도 않는다 | 총괄 | `.gitignore` 의 `tests/assets/big/` · `tests/out/` |
| 7-2 | 실사진에서 만든 분석 자료는 저장소에서 뺀다. 앞선 커밋의 기록에는 남아 있다 | 사용자(기록에 남는 것은 괜찮다고 함 — 총괄에게서 전해 들은 것이라 다시 확인하면 좋다) | 커밋 `5c91817` · `tests/auto/cases.test.ts` 의 `SNOW` |
| 7-3 | 배포는 GitHub Pages(GitHub Actions). 오픈소스 고지 파일을 같이 낸다 | 총괄 | `.github/workflows/pages.yml` · `public/licenses.txt` · `LICENSES_URL`(`src/ui/EmptyState.tsx`) |
| 7-4 | 화면 글은 짧은 해요체, 한 · 영. 화면 글에 작업 지시 · 개발 설명을 옮겨 적지 않는다 | 총괄 | `t('한국어', 'English')`(`src/ui/i18n.ts`) |

## 사용자에게 아직 물어야 하는 것

1. 「수평만」이 손으로 준 원근을 지우는 것을 그대로 둘지.
2. EXIF 없는 어두운 사진을 저녁 장면으로 보고 +0.8EV 에서 묶는 것(`SCENE.DUSK_UNKNOWN: 1`). 덜 묶으려면 0.75(상한 약 +1.4EV).
3. 모델 결과를 IndexedDB 에 남겨 새로 고친 뒤에도 다시 계산하지 않게 할지(6-9).
4. 고감도 RAW 의 자홍 치우침, 「부드럽게 · 필름」의 밝힘을 다음에 고칠지([KNOWN-ISSUES.md](KNOWN-ISSUES.md) A-1 · A-2).
5. 격리 머리글(COOP · COEP)을 서비스 워커로 붙여 모델 추론을 22~29초 → 12초로 줄일지. 앱 전체에 영향이 있다.
6. 휴대폰에서 히스토그램을 보일지.
7. LGPL(libheif · LibRaw)의 고지 밖 조건 — 법률 확인 거리.
