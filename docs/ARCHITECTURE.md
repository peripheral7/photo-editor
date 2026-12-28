# 구조

[목차](README.md) · 경위는 [DEVLOG.md](DEVLOG.md) · 사용자 결정은 [DECISIONS.md](DECISIONS.md) · 남은 문제는 [KNOWN-ISSUES.md](KNOWN-ISSUES.md)

커밋 `5c91817` 의 코드를 읽고 확인한 것만 적었다. 코드에서 확인하지 못하고 작업 보고에만 있는 것은 「(보고)」로 표시했다. 식의 세부는 각 파일 맨 위 주석에 있다.

## 1. 폴더

| 폴더 | 역할 | 들머리 |
|---|---|---|
| `src/core/` | 모든 모듈의 규격과 공통 수학. 다른 모듈은 여기만 믿고 서로를 모른다 | `types.ts`(규격) · `defaults.ts`(기본값 · `SLIDERS` 범위) · `color.ts`(화이트밸런스 · 기본 톤 `baseCurve` · 곡선) · `geometry.ts`(자르기 · 돌리기 · 원근) · `params.ts`(경로 읽기/쓰기 · `sanitizeParams`) |
| `src/engine/` | WebGL2 렌더러 | `index.ts` 의 `createRenderer(canvas)` → `renderer.ts`(`GlRenderer`). 셰이더 조각 `glsl/`, 세기 · 범위 상수 `tuning.ts`, 편집값 → uniform `uniforms.ts` |
| `src/decode/` | 파일 → `DecodedImage`. 일은 워커가 한다 | `index.ts` 의 `decoder` → `worker.ts`. RAW `raw.ts` · `develop.ts` · `exposure.ts`, 그릇 읽기 `container.ts`, HEIF `heif.ts` |
| `src/auto/` | 분석 · 자동조정 · 자동 반듯하게. 순수 TS(DOM 없음) | `index.ts`. `analyze.ts` · `adjust.ts` · `concepts.ts` · `constants.ts` · `model.ts`(밝기 예측) · `upright.ts` |
| `src/looks/` | 필터 자료와 「편집값 + 필터 → 엔진이 받는 값」. 순수 TS | `index.ts`. `resolve.ts`(`resolveParams`) · `patch.ts`(`applyPatch`) · `cube.ts`(`.cube`) · `data/*.ts`(필터 값 표) |
| `src/export/` | 내보내기: 크기 계산 · 그리기 · 줄이기 · 인코딩 · EXIF · 저장 | `index.ts`. `size.ts` · `render.ts` · `lanczos.ts` · `encode.ts` · `exif.ts` · `run.ts` · `settings.ts` |
| `src/redact/` | 가리기: 계산 · 워커 · 모델 · 원본에 덮기 | `session.ts`(화면 스레드 흐름) · `ops.ts`(계산) · `pixels.ts` · `worker.ts` · `model.ts` · `spec.ts` |
| `src/state/` | zustand 스토어. 패널 · 오버레이 · 대화창은 이 폴더의 함수만으로 일한다 | `store.ts` · `selectors.ts`(훅) · `persist.ts`(IndexedDB · localStorage) · `runtime.ts`(렌더러 · 디코드 결과처럼 직렬화 안 되는 것) · `modules.ts`(다른 모듈을 다시 내보내는 한 곳) |
| `src/ui/` | 화면 | `App.tsx` · `Viewport.tsx`(보기 창) · `panels/`(자동 · 필터 · 조정 · 자르기 · 부분 · 가리기) · `overlays/`(보기 창 위 도구) · `dialogs/` · `kit/`(슬라이더 · 단추 · 구역 등 공통 부품) |
| `src/styles/` | 일반 CSS. `tokens.css` 의 변수만 쓴다 | 부품마다 파일 하나 |
| `tests/` | 시험. 폴더 이름 = 모듈 또는 차수 | [TESTING.md](TESTING.md) |
| `public/licenses.txt` | 오픈소스 고지. `tests/export/licenses.cjs` 가 만든다 | |

의존 방향에서 알아 둘 것:
- `decode` 가 `engine/prepare.ts` 를 import 한다(큰 RAW 의 줄인 판 · 길잡이를 워커에서 미리 만들려고). 순수 계산 모듈이다.
- `auto/model.ts` 는 엔진 셰이더의 밝기 식을 그대로 옮긴 것이다. 숫자는 `engine/tuning.ts` 의 같은 이름을 읽는다. **엔진의 톤 식을 바꾸면 `auto/model.ts` 도 같이 고친다**(이름이 바뀌면 `tests/auto` 가 잡는다).
- `export/render.ts` 는 `redact/session.ts` 의 `holdRedact` 를 기다린다.

## 2. 편집값과 좌표

- 편집은 `EditParams`(JSON) 하나다. 원본 화소는 바꾸지 않는다(가리기만 예외 — 8절).
- 엔진은 `EditParams` 를 바로 받지 않는다. `resolveParams(p, { linearSource })` 가 필터를 풀어 넣은 `ResolvedParams` 를 받는다.
  - `profile.base` 의 `'auto'` 를 푼다: 선형 원본(RAW)이면 `'standard'`, 아니면 `'none'`.
  - 필터 값 × 세기/100 을 편집값에 **더한다**. 자동조정의 `TonePatch` 는 구역 값을 **바꿔 넣는다**(`applyPatch`).
- 좌표계 셋(`src/core/geometry.ts` 맨 위):

```
원본 uv ─(뒤집기 → 90도 돌리기)→ 방향 잡은 그림 o(0..1) ─(원근 → 기울임 → 자르기)→ 결과 uv(0..1)
```

  - **방향 잡은 그림** 좌표에 사는 것: 부분 보정(`LocalMask`), 가릴 곳(`RedactItem`), 기준선. 자르기 · 원근이 바뀌어도 그림에 붙어 따라간다.
  - **결과 평면** 좌표에 사는 것: 자르기 틀(`CropRect`). 그림 한가운데가 늘 (0.5, 0.5).

## 3. 렌더 파이프라인

`src/engine/glsl/main.ts` 가 조립한다. 캔버스 = 보이는 창 크기이고, 결과 화소마다 기하 행렬로 원본 좌표를 구해 원본 텍스처를 읽고 모든 보정을 한 패스에서 한다. 그래서 어떤 확대율에서도 화면 화소 수만큼만 계산한다. 작업 공간은 선형 sRGB 원색이다.

순서(셰이더 주석의 번호 그대로):

1. **원본 읽기** — `textureLod` 로 밉 단계를 고정해 읽는다(JS 에서 계산해 넘긴다 → 타일과 한 장이 같은 화소). 세부(`DETAIL`: 선명 · 노이즈 줄이기)는 여기서 원본 이웃을 읽어 처리한다.
   - 부분 보정(`LOCAL`): 마스크 가중치 × 보정값을 전체 보정값에 더해 같은 식으로 계산한다. 따로 한 번 더 그리지 않는다.
2. **화이트밸런스 · 노출** — 선형 곱(`uBaseGain × gain`). `baseExposure` 도 여기.
3. **디헤이즈 → 하이라이트 · 섀도** — 길잡이 판의 「주변 밝기」로 가중한다. 선형 곱은 화소와 주변의 차이를 바꾸지 않으므로 슬라이더를 움직여도 길잡이를 다시 만들지 않는다.
4. **기본 톤** — `standard` 는 `baseCurve`(밝기 비율 유지), `none` 은 1.0 초과분만 눌러 담기.
5. **명료도 · 잔결** → sRGB 인코딩 → **화면 톤**(대비 · 화이트 · 블랙 · 곡선).
6. **색** — HSL 8칸 · 생동감 · 채도 · 흑백 · 색 보정(`COLOR`) → 3D LUT(`LUT3D`) → 페이드.
7. (부분 보정은 1번에서 값에 더해졌다.)
8. **비네팅 → 번짐(`BLOOM`) → 그레인** → 넘침 경고.

- 설계 문서의 순서와 다른 점: 명료도 · 잔결이 기본 톤 바로 뒤에 온다(설계는 대비 뒤). 디헤이즈가 하이라이트 · 섀도 앞이다.
- 쓰지 않는 묶음은 `#define` 으로 뺀 셰이더 변형을 만든다(`V_TONE` · `V_COLOR` · `V_FX` · `V_BLOOM` 등). 자주 쓰는 변형은 미리 컴파일한다(`WARM_VARIANTS`).
- 넘침 경고 · 히스토그램의 넘침은 「두 채널 이상이 끝에 닿은 화소」 기준이다.

### 원본 텍스처와 길잡이 판

- 비트맵 · 8비트는 `SRGB8_ALPHA8`, 16비트는 `RGBA16F`. 밉맵을 만든다.
- 길잡이 판(`src/engine/guides.ts`)은 CPU 에서 만드는 빠른 guided filter 계수 (a, b)다. 셰이더가 화소마다 `q = a·L + b` 로 편다 → 경계에 띠가 안 생긴다.
  - 넓은 판(하이라이트 · 섀도) · 명료도 판 · 안개 판(어두운 채널). 긴 변 `GUIDE_EDGE` 384.
  - 잔결용 판은 원본의 1/4(`GUIDE_A_DIV`)을 GPU 에서 흐린다.
- 큰 16비트 원본(긴 변 > `PROXY_EDGE` 2048): `setImage` 는 줄인 판만 올리고, 온 크기는 뒤에서 줄 묶음으로 나눠 올린다(`uploadDeferred`). 다 올라왔는지는 `sourceReady()` · `whenReady()`. `renderFull` 은 스스로 기다린다.
- 끄는 동안 가볍게(`setInteractive`): 제 해상도 프레임이 `INTERACTIVE_SLOW_MS` 40ms 를 넘으면 낮은 해상도로 그려 늘리고, 놓으면 제 해상도로 다시 그린다. `Viewport.tsx` 가 `doc.dirty` 로 켠다.
- 세부(선명 · 노이즈)는 확대율 `DETAIL_MIN_SCALE` 0.3 미만에서 계산하지 않는다. 맞춤 화면과 100% 가 달라 보일 수 있다.

### 그리는 길 넷

| 함수 | 쓰는 곳 |
|---|---|
| `requestRender` / 주 패스 | 보기 창 |
| `renderThumb(p, maxEdge)` | 필터 · 자동 미리보기, 필름스트립, 자동 반듯하게에 넣는 그림. 화면 상태를 건드리지 않는다 |
| `readAnalysis(256)` · `readHistogram()` | 자동조정 분석 · 히스토그램 |
| `renderFull(p, opts)` | 내보내기. 타일로 나눠 `readPixels` → 2D 캔버스에 조립 |

`renderFull` 의 타일: 크기를 정해 주지 않으면 `TILE_START` 512 에서 시작해 줄마다 걸린 시간을 재서 고친다(`TILE_BUDGET_MS` 250 을 넘으면 반, 1/8 아래면 두 배, `TILE_MIN` 256 ~ 2048). 타일 사이에 이벤트 루프를 양보한다. 길잡이 · 번짐은 전체 기준이라 타일 이음매가 없다.

## 4. 기하: 원근 · 기울임 · 자르기

`src/core/geometry.ts` 의 `projection(W, H, tilt)`.

### 행렬

결과 평면의 점 → 방향 잡은 그림의 점:

```
fwd = B · G · A          (G = Rx(vertical) · Ry(horizontal) · Rz(straighten) 을 평면에 옮긴 것 + 가운데 고정)
```

- `A`: 0..1 → 가운데가 0 인 화소 좌표. `B`: 화소 → 0..1.
- 가상 초점 `f = PERSP_FOCAL(0.8) × 긴 변`.
- 순서는 **원근 먼저, 그다음 기울임**(사용자 지정 — [DECISIONS.md](DECISIONS.md) 4-4). 결과에서 그림 쪽으로 읽으면 `Rz` 가 먼저 곱해진다.
- **가운데 고정**: 그림 한가운데가 늘 결과 평면의 (0.5, 0.5)에 오게 평면 안 평행이동이 들어 있다. 평행이동은 선의 방향을 바꾸지 않으므로 풀이 값에는 영향이 없다. 이것이 없으면 원근을 줄 때 그림이 `f·tan(각)` 만큼 밀린다.
- 거꾸로(`inv`)는 그림 한가운데에서 z = 1 이 되게 정규화한다.
- 셰이더(`glsl/main.ts`): `t = M * vec3(uv, 1); t.xy / t.z`. 눈 뒤(z ≤ 0)는 그림 밖(투명). 원근이면 화소마다 야코비안으로 밉 단계를 고른다(더 줄어드는 쪽에 맞춤).
- 원근이 0 이면 예전(기울임만) 식을 그대로 탄다. 2차 결과와 화소가 같다.

### 부호

| 값 | 양수의 뜻 |
|---|---|
| `straighten` | 그림이 시계 방향으로 돈다. −45..45 |
| `vertical` | **위로 벌어진 건물(내려다본 사진)을 편다.** 음수 = 위로 좁아진 건물(올려다본 사진)을 편다. 슬라이더 −30..30 |
| `horizontal` | 오른쪽이 벌어진 그림을 편다(오른쪽이 좁아진다). 슬라이더 −30..30 |
| `rotate90` | 시계 방향 90도 횟수 |

- 설계 문서의 첫 주석은 `vertical` 부호가 반대로 적혀 있었다. 구현과 시험(`tests/core/perspective.test.ts`)이 맞는 쪽이다.
- 저장값 한계는 `PERSP_MAX` 34°다. 슬라이더는 ±30 이지만 둘 다 30 인 채 90도 돌리면 33.7° 가 나온다. 36° 부터는 그림 귀가 눈 뒤로 넘어간다(보고).
- 90도 돌리기 · 뒤집기는 원근 값도 바꾼다(`rotateView` · `flipView`). 한쪽 원근만 있으면 자리만 바뀌고, 둘 다 있으면 다시 푼다 — 이때 기울임 값도 조금 바뀐다(결과 그림은 통째로 돈 것과 같다).

### 자르기 틀

- 틀은 결과 평면 안의 축 정렬 사각형이다. 원근이 0 이면 「기울인 좌표계」의 사각형과 같다.
- 틀이 그림 안인지는 「결과 평면으로 보낸 그림 네 귀의 볼록 사각형」(`imageQuad`) 안인지로 본다(`cropInside`).
- 원근 · 기울임을 바꿀 때: `carryCrop`(틀 가운데의 그림 내용을 따라가고 크기 · 비율 유지) → 넘치면 `shrinkCrop`(중심에서 줄임). 가장 큰 넓이를 찾아 옮기지 않는다(구도 유지).
- 자르기 화면은 그림 전체를 보여 준다. 보여 줄 범위는 가운데에서 그림 크기의 `VIEW_REACH` 1.5배까지다.
- **화면에서 원근 · 기울임을 바꿀 때는 `cropSession.setPerspective` / `setTilt` → `commitCrop(…)` 를 쓴다.** `setValue('geometry.vertical', …)` 로 직접 넣으면 틀이 따라오지 않아 빈 곳이 결과에 들어간다.
- 설정을 다른 사진에 넣을 때(`mergeSettings`)와 내보내기 직전(`exportParams`)에 틀을 대상 크기로 다시 맞춘다.

## 5. RAW 현상

`src/decode/raw.ts` → `develop.ts` → `exposure.ts`. 전부 워커 안이다. 디코더는 줄이 둘이다(`heavy` 큰 그림 · `light` 작은 그림). 취소하면 워커째 버리고 새로 띄운다(LibRaw 는 중간 취소가 없다).

1. **그릇 읽기**(`container.ts`): 내장 JPEG · 방향 · 원본 크기. 내장 JPEG 을 `onPreview` 로 먼저 넘긴다.
2. **LibRaw 설정**(`raw.ts` 의 `settings`): 카메라 화이트밸런스, 16비트, 선형(`gamm: [1,1,0,0,0,0]`), `outputColor: 0`(카메라 원색), `highlight: 1`(자르지 않기), `noAutoBright`, `userQual: 3`(AHD).
3. **검정 받침**: LibRaw 는 검정을 뺀 뒤 0 에서 잘라 어두운 곳 노이즈가 한쪽만 남는다. 그래서 `userBlack = 검정 − 받침` 으로 덜 빼고 풀고, `develop` 이 채널별 받침을 뺀다. 받침 = `min(검정, maximum × PEDESTAL_SHARE(1/64))`. LibRaw 가 공통 검정을 0 으로 주는 형식은 받침 없이 푼다.
4. **develop**(순수 계산, `develop.ts` 맨 위 주석):
   - 넘친 채널은 살아 있는 채널들의 기하 평균까지 올린다 → 흰 하이라이트가 회색으로 돌아온다(자홍 없음).
   - 가장 찬 채널이 포화에 다가가고 둘째로 찬 채널도 차오를수록 흰색으로 섞는다 → 색 → 흰색이 계단 없이.
   - 카메라 → sRGB 행렬.
   - 어두운 곳의 음수는 자르지 않고 부호째 남긴다. 결과 버퍼의 0점이 `OUT_BLACK` 4096 이다.
   - 진짜 뜨거운 화소(여덟 이웃 모두의 `HOT_RATIO` 3배 넘는 외톨이)는 이웃 평균으로(`suppressHotPixels`).
5. **기본 밝기**(`exposure.ts`): `baseExposure` = 내장 JPEG 의 중간 밝기에 `baseCurve` 를 지난 값이 맞게 푼 EV. 없으면 센서 여유 + DNG BaselineExposure 또는 기본값. `whiteLevel = 2^baseExposure`.
6. **넘기기**: `pixels: { type: 'u16', linear: true, black }`. 버퍼는 Transferable. 큰 원본이면 워커가 `prepareSource` 로 줄인 판 · 분석용 작은 그림 · 길잡이를 만들어 붙인다.

- **`PixelSource.black` 을 지킨다.** 선형 16비트 화소를 직접 읽는 곳은 `(v − black) / (65535 − black)`. 화소 객체를 복사할 때 `black` 을 떨어뜨리지 않는다. 엔진은 0점을 뺀 부호 있는 half 로 올리고, 밉 · 줄인 판은 부호째 평균한 뒤에만 0 에서 자른다.
- LibRaw 가 못 풀면 내장 JPEG 으로 열고 `previewOnly: true`. 화면이 알림을 띄운다.
- 텍스처 한계보다 큰 원본은 워커에서 줄여 넘긴다(`decode` 의 `maxEdge: renderer.caps.maxTextureSize`). 그래서 `doc.width/height` 가 `meta.width/height` 보다 작을 수 있다. **크기 계산은 `doc.width/height` 기준.**
- RAW 처음 값: 선형 RAW 를 열면 세부(선명 · 노이즈)가 `rawDetail(meta)` 로 시작한다(ISO 에 따라). 초기화 · 「바뀜」 점 · 더블클릭의 기준은 0 이 아니라 `baseParams(doc)` 다.

그 밖 형식: JPEG · PNG · WebP · AVIF · GIF · BMP 는 `createImageBitmap`. 16비트 PNG · TIFF 는 직접 읽는다(`png16.ts` · `tiff.ts`). HEIC 는 브라우저가 풀면 그대로, 아니면 libheif(10비트 · 넓은 색은 16비트로, `colorspace.ts` 가 sRGB 로).

## 6. 자동

### 자동조정 (`src/auto/`)

```
renderer.readAnalysis(256) → analyze(img, { meta, linearSource, whiteLevel }) → ImageStats
  → autoAdjust(stats, conceptId, { strength }) → TonePatch → applyPatch
```

- 분석은 기본 톤을 지난 「표시 밝기」 기준이다. **`whiteLevel` 을 꼭 넘긴다**(빠지면 RAW 밝기를 잘못 본다 — 1차의 버그).
- 밝기 풀이(`solveLight`): 예측 모델(`model.ts`)로 「이 값이면 밝기가 이렇게 된다」를 다시 재며 목표에 맞춘다.
- 컨셉 13개(`concepts.ts`)는 바탕 보정 위에 성격을 더한다. 양은 분석값에 따라 달라진다.
- 결과는 톤 구역을 늘 전부 채워서 낸다(컨셉을 바꿔도 앞 컨셉의 값이 남지 않게). `effects.grainColor` 만 뺀다.
- 어두운 장면 상한: `scores.dusk` = 중간 밝기가 낮음 × 밝은 화소가 적음 × 장면 밝기의 증거(EXIF 로 어림한 EV100. `DUSK_EV` 8.5 아래면 저녁 · 실내, 11.5 위면 낮의 노출 실수). 촬영값이 없으면 어두운 장면으로 본다(`DUSK_UNKNOWN`). `dusk` 만큼 노출 올림 · 목표 밝기 · 대비 · 끝점에 상한이 걸린다(`TONE.DUSK_*`).
- 화면 쪽(`src/ui/panels/autoSession.ts`): `toggleAuto` · `applyAuto`. 「자동이 넣은 값과 다른 칸 = 사용자가 고친 값」으로 보고 끌 때 · 컨셉을 바꿀 때 남긴다. 끌 때 남긴 값은 문서별로 기억해 다시 켜면 자동 위에 얹는다(세션 안에서만).

### 자동 반듯하게 · 기준선 (`src/auto/upright.ts`)

```
renderThumb(기하만 초기화한 편집값, UPRIGHT_TUNE.EDGE 640) → estimateUpright(...) → UprightSolve
사용자가 그은 선 → solveGuides(guides, size) → UprightSolve
uprightAmount(solve, 'auto' | 'level' | 'guides', strength?) → cropSession.setTilt → commitCrop
```

- 선분 검출 → 세로 무리 · 가로 무리 → 결과 좌표에서 세로는 수직, 가로는 수평이 되는 (기울임, 수직, 수평)을 푼다. 행렬은 `core/geometry` 의 것만 쓴다.
- 실패 사유: `few-lines` · `one-sided`(세로선이 한쪽에 몰림) · `no-gain`(선이 서로 안 맞음 등). 실패하면 값은 0 이다.
- `uprightAmount`:
  - `'level'` = 원근 0, 기울임만.
  - `'auto'` = 원근 × `AUTO_PERSP_SHARE` 0.15, 각 `AUTO_PERSP_MAX` 3° 상한. 기울임은 그 약한 원근에서 가로선이 수평이 되게 다시 푼다.
  - `'guides'` = 원근 × 세기(기본 `GUIDE_PERSP_SHARE` 0.35).
- 기준선: 세로선 둘이 폭의 `GUIDE_APART_V` 4% 넘게 떨어져야 수직 원근을, 가로선 둘이 높이의 `GUIDE_APART_H` 20% 넘게 떨어져야 수평 원근을 푼다.
- 화면(`src/ui/overlays/guideSession.ts`): 기준선은 편집값이 아니라 한 판 상태다(자르기를 떠나거나 사진이 바뀌면 비운다). 풀이는 선을 놓을 때 한다. 종류마다 `GUIDE_MAX` 4개.

## 7. 내보내기 (`src/export/`)

```
editor().exportParams(docId)            꺼 둔 구역 반영 · 진짜 자르기 · 틀 안전망
  → planSize(결과 크기, settings)        파일 화소 · 그림 자리
  → renderOne(renderer, params, source, settings)
       holdRedact(...)                  가릴 곳이 원본에 다 덮일 때까지 기다림
       renderer.renderFull(resolved)    원본 크기로 타일 렌더
       Lanczos 3 으로 줄이기             lanczos.ts
  → encode → EXIF 붙이기 → 저장
```

- **파일은 줄이는 크기여도 원본 크기로 그린 뒤 줄인다**(`renderOne` 의 `sharp`). 축소 배율로 바로 그리면 무르다(3차 검토 10번). 미리보기만 빠른 길(`quick`).
- 내보내기 창은 원본 크기 결과를 하나 잡아 두고(`cacheKey`) 크기만 바꿀 때 다시 그리지 않는다. 창을 닫으면 놓는다(`dropRenderCache`).
- EXIF 는 JPEG 결과에만 넣는다. JPEG · HEIC 원본은 원본 APP1 을 고쳐 쓰고(`patchExif`: 방향 1 로, 크기 갱신), RAW 는 `ImageMeta` 로 새로 쓴다.
- 「위치 정보 빼기」: IFD0 에서 GPS 주소 칸을 빼고 GPS IFD 의 값 바이트도 0 으로 덮는다. 깨끗이 못 빼면 원본 EXIF 를 버리고 새로 쓴다(보고. 제조사 노트 안의 위치는 살피지 않는다).
- 여러 장(`run.ts`): 문서를 차례로 띄워(`showDoc`) 그린다. 디코드 결과는 최근 2장만 보관하므로(`KEEP_DECODED`) RAW 는 장마다 다시 푼다.
- 설정 저장: localStorage `hyeonsangsil.export`(지난 값 + 자주 쓰는 값).

## 8. 가리기 (`src/redact/`)

가리기는 편집값 `params.redact`(네모 목록, 방향 잡은 그림 좌표)에 산다. 실행 취소 · 저장 · 내보내기가 그대로 된다. **화소 계산은 결과가 아니라 원본에서 한다**(RAW 는 선형 값을 「보이는 값」으로 바꿔 계산하고 되돌린다 — `pixels.ts`).

### 흐름 (`session.ts`)

```
편집값의 가리기 목록 → pass(): 네모마다 계산(워커) → renderer.patchSource(덮을 네모들, 되돌릴 네모들)
```

- 계산한 네모를 **렌더러의 원본 텍스처에 덮는다**. 그래서 화면 · 미리보기 · `renderFull` 이 같은 화소를 읽는다. 렌더러는 밉 · 잔결 판을 다시 만들고, 원본을 다시 올릴 때 다시 덮는다.
- 「표시만」은 화면에서만 덮기를 걷는다. 내보내기와 필름스트립 작은 그림은 늘 가린 모습이다.
- 내보내기는 `holdRedact(renderer, params)` 로 「다 덮였음」을 기다린다. 못 덮으면 던져서 가려지지 않은 파일이 나가지 않는다.

### 쌓기

- 네모는 **목록 순서대로 쌓는다.** 뒤 네모는 앞 네모까지 덮인 그림을 읽어 계산하고 그 위에 섞는다. 다른 네모 안의 값은 쓰지도 건드리지도 않고, 겹친 곳은 뒤 네모가 덮는다.
- 이렇게 하지 않으면 붙거나 겹친 네모에서 먼저 가린 곳이 다시 드러난다(4차 검토 1번 — 상 등급).
- 결과는 열쇠(네모 · 방식 · 세기 · 둘레의 다른 네모)로 기억한다. `CACHE_MAX` 120개 · `CACHE_BYTES` 256MB 까지, 탭이 열려 있는 동안만.
- 한계: 네모 하나가 `PATCH_MAX` 1,200만 화소를 넘으면 가리지 않고 알린다. `REGION_MAX` 600만 화소를 넘는 조각은 줄여 계산한다.

### 워커 둘

- 빠른 방식(메우기 · 흐림 · 모자이크 · 단색)용 하나, 모델용 하나. 모델을 받거나 추론하는 동안에도 다른 네모가 바로 가려지게 하려는 것이다.
- 모델 네모는 **먼저 모델 없는 메우기로 덮고**, 뒤에서 한 곳씩 계산해 바꿔 끼운다(`pass` 의 `pending` → `startModel`).

### 방식 (`ops.ts`)

- 길이 상수는 긴 변 `UNIT_EDGE` 6016 화소 사진 기준이고 `unit` 을 곱해 쓴다.
- **메우기**(`fillPlain`): 네모 + 번진 빛을 지우고 가장자리 값을 안으로 부드럽게 잇는다 → 주변의 진짜 결을 `GRAIN_BLOCK` 48화소 조각으로 옮겨 심는다. 번진 빛은 네모에서 밖으로 갈수록 어두워지는 데까지만 따라간다.
- **모델**(`modelFinish` 앞뒤 처리): 구멍 둘레를 정사각형으로 잘라 `MODEL_SIZE` 512 로 줄이고, 어두운 사진은 감마 `MODEL_GAMMA` 0.55 로 밝혀 넣은 뒤 되돌린다. 모델 그림은 흐려서 큰 모양만 쓰고 결은 주변에서 옮겨 심는다. 구멍이 조각의 `WIDE_HOLE` 35% 를 넘으면 「넓음」으로 알린다.
- **흐림 · 모자이크**: 세기 0 에도 바닥이 있다(모자이크 칸은 네모 짧은 변의 `MOSAIC_MIN` 0.2 ~ `MOSAIC_MAX` 0.42배, 흐림 반경은 `BLUR_MIN` 0.25 ~ `BLUR_MAX` 0.6배).

### 모델 받기 (`model.ts`, 워커 안)

- LaMa ONNX, 208MB. 주소는 `MODEL_URL`(`session.ts`. 빌드 때 `VITE_LAMA_URL` 로 바꿀 수 있다).
- **사용자가 「모델 받기」를 누를 때만 받는다.** 그 전에는 `cachedOnly` 로 Cache Storage(`hyeonsangsil-model-v1`)의 저장본만 본다.
- 받기는 스트림으로 읽어 진행률을 보내고 `AbortSignal` 로 취소한다. 다 받으면 Cache Storage 에 넣는다.
- 세션: onnxruntime-web, 실행 제공자 `wasm`. 스레드는 격리된 페이지(`crossOriginIsolated`)에서만 여러 개, 아니면 1개.
- WebGPU 는 코드에 있지만 꺼 뒀다(`USE_WEBGPU = false`). 켜면 WebGPU 먼저 → 실패 시 WASM.
- 받기 실패 · 취소 · 메모리 부족이면 알림을 띄우고 모델 없는 메우기로 돌아간다.

## 9. 상태와 저장

- 문서 열기(`store.ts` 의 `openFiles`): `decoder.decode(file, { onPreview, maxEdge })` → 미리보기 먼저 → 전체 → `renderer.setImage` → `readAnalysis` → `analyze`.
- 편집: 끄는 중은 `update(fn)`(기록 없음), 놓으면 `commit(label)`(기록 한 칸). `setValue(path, v, { commit })` 가 둘을 묶는다.
- 구역 눈으로 끈 경로는 문서의 `disabled` 에 두고, 그릴 때 · 내보낼 때만 기본값으로 본다. 내보내기는 `exportParams()` 를 써야 한다.
- 저장(`persist.ts`):
  - IndexedDB `hyeonsangsil` 의 `edits`(문서별 편집값, 열쇠 = 파일 이름 + 크기 + 수정 시각) · `luts` · `presets`. 커밋 `SAVE_DELAY` 0.5초 뒤 저장.
  - localStorage: `hyeonsangsil.prefs`(언어 등) · `hyeonsangsil.export` · `hyeonsangsil.looks`(즐겨찾기 · 최근).
  - 화소는 어디에도 저장하지 않는다. Cache Storage 에는 모델 파일만 있다.
- 같은 파일을 다시 열면 지난 편집값이 이어진다(「이어서 편집」).
- 개발 빌드에서만 `window.__editor` 가 있다(시험 스크립트가 쓴다).

## 10. 빌드 · 배포

- `vite.config.ts`: `base: './'`(하위 경로에 올려도 워커 · wasm · 글꼴을 읽는다), 워커는 ES 모듈.
- `dropLibrawThreadWorker` 플러그인: libraw.js 가 스레드용으로 자기 자신을 워커로 띄우는 줄을 빼서 같은 조각이 두 번 묶이지 않게 한다. 패키지 판이 바뀌어 그 줄을 못 찾으면 경고만 내고 조각이 둘이 된다.
- 개발 서버 포트 5183, preview 5184. 캐시 폴더는 `PHOTO_VITE_CACHE` 로 바꾼다.
- `.github/workflows/pages.yml`: `main` 에 push 하면 Node 22 로 `npm ci` → `npm run build` → `dist/` 를 Pages 에 올린다. 저장소 Settings → Pages → Source 를 GitHub Actions 로 한 번 바꿔야 한다.
- COOP · COEP 는 필요 없다. CSP 를 건다면 `worker-src 'self'` 와 `script-src 'wasm-unsafe-eval'` 이 필요하다(보고).
