# 시험

[목차](README.md) · 무엇을 지키는 시험인지는 [DEVLOG.md](DEVLOG.md) · 구조는 [ARCHITECTURE.md](ARCHITECTURE.md) · 못 잰 것은 [KNOWN-ISSUES.md](KNOWN-ISSUES.md)

시험은 두 갈래다.

1. **vitest**(`tests/**/*.test.ts`) — 순수 계산과, 스스로 브라우저를 띄우는 엔진 시험. `npm test` 한 줄.
2. **브라우저 흐름 스크립트**(`tests/*/*.cjs` · `*.mjs`) — 개발 서버를 따로 띄워 놓고 Playwright(헤드리스 Chromium)로 앱을 진짜로 누른다. 스크립트마다 `ok` / `FAIL` 줄을 찍고 실패가 있으면 종료 코드 1.

모든 숫자 기준은 헤드리스 Chromium + 소프트웨어 렌더에서 맞춘 것이다. 진짜 GPU · 다른 브라우저에서는 돌려 본 적이 없다.

## 0. 준비

- Node.js 22. `npm ci`.
- **Playwright 는 `package.json` 에 없다.** 개발 때는 전역에 설치된 것을 썼다(`require('playwright')` 가 풀려야 한다 — 전역 모듈 경로가 `NODE_PATH` 에 있거나, 따로 설치). 없으면 vitest 의 엔진 브라우저 시험은 건너뛰고(`describe.skipIf(!hasBrowser)`), `.cjs` 스크립트는 못 돈다.
- 일부 스크립트는 Python 3 + Pillow 로 내려받은 파일을 검사한다(`tests/export/inspect.py` 등). 시험 파일을 다시 만들려면 `pip install pillow-heif tifffile imagecodecs`.
- 헤드리스 Chromium 은 로캘이 비면 한글 파일 이름을 `download` 로 바꾼다. 내보내기 시험 서버는 `LANG=C.UTF-8` 로 띄운다.
- 결과물(스크린샷 · 내려받은 파일 · 수치 JSON)은 `tests/out/<이름>/` 에 쌓인다. git 제외다. 개발 때는 2.5GB 까지 갔다 — 가끔 지운다.

## 1. 늘 돌리는 것

```
npx tsc --noEmit        # 오류 0 이어야 한다
npx vitest run          # 4차 끝에 417 통과 · 4 건너뜀
npx vite build          # tsc 를 포함한 npm run build 도 같다
```

- `5c91817` 뒤의 통과 수는 다시 세지 않았다(모름). 그 커밋으로 `tests/auto/cases.test.ts` 가 git 밖 자료가 없으면 건너뛰게 바뀌어, 자료가 없는 곳에서는 건너뜀이 하나 늘 것이다.
- 다른 무거운 일과 같이 돌리면 `tests/looks/resolve.test.ts` 가 5초 한도를 넘겨 실패한 적이 있다(따로 돌리면 통과).
- 다른 사람의 `dist/` 와 겹치지 않게 하려면 `npx vite build --outDir <임시 폴더>`.

### vitest 묶음

| 폴더 | 무엇을 보나 | 조건 |
|---|---|---|
| `tests/core.test.ts` · `tests/core/` | 색 수학, 사영 행렬 · 부호 · 왕복, 원근에서의 자르기 틀(던지지 않고 그림 안) | — |
| `tests/props/` | 속성 시험(fast-check): 기록 모델, 닫기 · 새로고침 때 저장, 깨진 설정 파일, 기하 왕복, 파일 크기 · 이름, 빠른 계산 = 고치기 전 식. **`fc.assert` 는 Promise 를 돌려준다 — `await` 하거나 `return` 하지 않으면 실패해도 통과로 센다** | — |
| `tests/engine/unit.test.ts` | uniform 계산, 길잡이, half 변환 | — |
| `tests/engine/browser.test.ts` | 헤드리스 Chromium 에서 ① 항등 ③ 타일 = 한 장 ④ 기하 · 원근 ⑤ 선형 16비트 ⑨ 음수 원본 등 | Playwright 가 있어야 돈다. 스스로 vite(포트 5192, 캐시 `node_modules/.vite-engine`)를 띄운다. `ENGINE_PERF=1` 이면 속도(⑥), `ENGINE_SHOTS=1` 이면 그림 모음 |
| `tests/decode/*.test.ts` | develop(하이라이트 · 받침 · 음수 · 뜨거운 화소), 기본 밝기, 그릇 읽기, 화소 | — |
| `tests/auto/auto.test.ts` | 합성 장면 13종에서 방향 · 크기 · 범위, 어두운 장면 상한 | — |
| `tests/auto/cases.test.ts` | **사용자가 정한 자동 결과**(저녁 눈 RAW: 균형은 조금 어둡게, 대비는 넓게) | `tests/assets/big/snow-evening.json` 이 있을 때만. 없으면 건너뛴다 — **그러면 이 결정을 지키는 시험이 없는 것이다** |
| `tests/auto/upright.test.ts` | 기준선 기준값, 합성 격자, 반례(무작위 선 → 실패) | — |
| `tests/auto3/grain.test.ts` | 색 알갱이 값, 알갱이 칸이 원본 화소 기준인지, 필터 그레인과 합치기, 옛 저장본 읽기 | — |
| `tests/auto3/real.test.ts` | 실사진 분석 그림으로 자동 값 표 | `AUTO3_CASES=<폴더>` 가 있을 때만 |
| `tests/looks/` | 필터 48개 규격 · 범위 · 세기 0 = 없음 · 서로 구별 · 상표 없음 · `.cube` | `LOOKS_SHEET=1` 이면 견본 그림 쓰기 |
| `tests/export/*.test.ts` | 크기 계산, 이름, 설정 저장, EXIF · GPS 빼기, 사이드카, Lanczos, 고지 파일이 `node_modules` 와 같은지 | — |
| `tests/redact/ops.test.ts` | 가리기 계산(쌓기 · 세기 바닥 · 번진 빛 범위 등) | — |
| `tests/shell/store.test.ts` · `tests/tools/math.test.ts` | 스토어(기록 · 구역 끄기 · 설정 맞추기), 자르기 · 범위 수학 | — |

## 2. git 밖 자료 — `tests/assets/big/`

`.gitignore` 에 있다. **사용자의 사진이라 저장소의 추적되는 폴더로 복사하지 않는다. 화소를 시험 자료로 새로 저장하지도 않는다.** 결과물은 `tests/out/` 에만 둔다.

| 파일 | 무엇 | 없으면 |
|---|---|---|
| 저녁 눈 RAW(2,400만 화소 NEF 한 장) | 대부분의 「nef」 흐름이 여는 기준 사진. 파일 이름은 `tests/integrate2/lib.cjs` 의 `FILES.nef` · `tests/engine/rawq/paths.mjs` 의 `NEF` | 「nef」 인자를 준 흐름을 못 돌린다. `tests/export/pages.cjs` · `raw.cjs` 는 합성 DNG 로 대신하거나 건너뛴다 |
| `set/` 의 실사진 묶음(`0-…` · `1` ~ `7` 의 NEF 와 `.prev.jpg`) | 저녁~밤 RAW. `7` 은 기준 사진과 같은 파일이다 | `tests/integrate3/real.cjs` · `tests/crop3/run.cjs 4\|5` · `tests/redact/real*.cjs` · `tests/auto3/measure.cjs` · `tests/upright/run.cjs` · `tests/geo/run.cjs` · `tests/rawq3/` 를 못 돌린다 |
| `snow-evening.json` | 기준 사진의 128×85 분석 그림(88KB) | `tests/auto/cases.test.ts` 가 건너뛴다 |
| `boxes.json` | 실사진 한 장에서 가릴 곳의 네모 목록 | **개발 폴더에도 없었다**(개발 때는 임시 폴더의 것을 `REDACT_BOXES` 로 가리켰다). `tests/redact/model.cjs 6` · `real.cjs` · `real4.cjs` 는 이 파일이 있어야 돈다. 꼴: `[{ "n": 번호, "box": [x0, y0, x1, y1], "what": 메모 }]`, 좌표는 너비 2000 화소 기준 |
| `big.dng`(92MB) · `big.jpg` | 4,500만 화소 합성 파일. 사용자 사진이 아니다 | `python3 tests/decode/make-assets.py --big` 로 만든다 |

- 추적되는 합성 자료: `tests/assets/scene.jpg` · `scene.png`, `tests/decode/assets/`(DNG · HEIC · TIFF · 가짜 그릇 21개), `tests/engine/assets/`, `tests/export/assets/gps-*.jpg`(GPS 가 든 합성 JPEG).
- 새 실사진으로 바꾸면 스크립트의 파일 이름 · 기준선 좌표 · 네모 좌표를 같이 바꿔야 한다. 실사진에 묶인 숫자 기준(예: 기준선 다 폄 6.67° / 15.84°)은 `tests/auto/upright.test.ts` 에 좌표로 들어 있어 사진 없이도 돈다.

## 3. 브라우저 흐름 스크립트

공통: 서버를 띄운다 → 스크립트를 돌린다 → 서버를 끈다. 주소는 환경변수로 바꾼다. 서버 설정은 대부분 `hmr: false` · `watch: null` 이라 **소스를 고치면 서버를 다시 띄워야 반영된다**(이것에 여러 번 속았다).

```
node node_modules/.bin/vite --config tests/<이름>/vite.config.ts     # 서버
node tests/<이름>/<스크립트>.cjs [인자]                               # 시험
```

| 묶음 | 포트 | 주소 변수 | 스크립트 → 무엇 |
|---|---|---|---|
| `tests/shell/` | 5193(`PHOTO_VITE_CACHE=node_modules/.vite-shell npx vite --port 5193`) | `SHELL_URL` | `interact.cjs` 슬라이더 · 기록 · 확대/이동 · 단축키 · 저장본 잇기 · 언어. `shots.cjs` 3너비 배치 |
| `tests/decode/` | 5192(개발) · 5193(빌드 preview) | 인자로 주소, `DECODE_ASSETS` | `run.cjs` 진짜 워커 · wasm 으로 80항목. 먼저 `python3 tests/decode/make-assets.py` |
| `tests/integrate/` | 5195(`PHOTO_VITE_CACHE=node_modules/.vite-int npx vite --port 5195`) · 빌드 5196 | `INT_URL` · `INT_BUILD_URL` · `INT_NEF` | `flow.cjs` JPG 흐름 · `raw.cjs` DNG · HEIC · NEF · `build.cjs` 빌드 결과 · `sheet.cjs` 접촉 인화 |
| `tests/adjust/` | 5207 | `ADJUST_URL` | `interact.cjs` 조정 탭(곡선 · 바퀴 · 터치 · RAW) · `shots.cjs` |
| `tests/autolooks/` | 5247 | `AUTOLOOKS_URL` · `AUTOLOOKS_PHOTO` · `AUTOLOOKS_SIZE` | `shots.cjs` 자동 · 필터 탭 · 히스토그램 |
| `tests/tools/` | 5227 | `TOOLS_URL` | `crop.cjs` · `mask.cjs` · `extra.cjs` `[1600\|1200\|375] [scene\|nef]`, `touch.cjs` |
| `tests/export/` | 5197 | `EXPORT_URL` | `run.cjs` 내려받은 파일의 크기 · 형식 · EXIF · 화소(`EXPORT_SKIP_BIG=1` 로 큰 사진 빼기) · `gps.cjs` · `presets.cjs` · `raw.cjs` · `estimate.cjs` · `shots.cjs` |
| `tests/export/pages.cjs` | 스스로 서빙(`PAGES_PORT`) | — | `npm run build` 뒤 `dist/` 를 하위 경로로 서빙해 워커 · wasm · 글꼴 · 고지 링크 · RAW 열기 |
| `tests/integrate2/` | 5295 · 빌드 preview 5296 | `INT_URL` | `flow.cjs [scene\|nef] [1600\|1200\|375]` 사용자 흐름 전체 · `screens.cjs` 화면 모음 · `identity.cjs` 안 바꾸고 내보내기 = 원본 · `interactive.cjs` · `build.cjs` |
| `tests/geo/` | 5231 | `TOOLS_URL` | `app.cjs 1600 scene` 원근에서 틀 · 부분 보정 · 흰색 고르기. `run.cjs <NEF>` 실사진에 기준값 적용 |
| `tests/upright/` | 5236 | `UPRIGHT_URL` · `UPRIGHT_EXPOSURE` | `run.cjs <사진…>` 자동 반듯하게 결과와 찾은 선 |
| `tests/crop3/` | 5237 | `TOOLS_URL` | `run.cjs [1600\|1200\|375] [scene\|4\|5] [ko\|en]` 원근 슬라이더 · 자동 · 기준선. `touch.cjs` |
| `tests/auto3/` | 5341 | `AUTO3_URL` | `shots.cjs` 그레인 화면 · `grain.cjs` + `grain_corr.py` 알갱이 수치 · `measure.cjs` + `sheet.py` 실사진 자동 표 |
| `tests/integrate3/` | 5313 | `INT3_URL` | `autotoggle.cjs` 자동조정 체크 · `real.cjs [사진…]` 실사진 흐름(`FULL=1` 원본 크기) · `screens.cjs` |
| `tests/fix3/` | 5343 | 위 변수들 | 3차 고침 확인용 서버 설정만 있다. 다른 묶음의 스크립트를 이 주소로 돌렸다 |
| `tests/rawq3/` · `tests/engine/rawq/` | 스스로 띄움(5396 · 5196), 앱 서버 5397 · 5197 | `FILES` · `PED` · `NR` · `EV` · `EVS` · `RAWQ_FILE` | `node tests/rawq3/run.mjs <작업 파일.mjs>` 진짜 RAW 를 엔진 시험 페이지에서 풀어 수치 · 그림(받침 · 검은 점 · 노이즈 · 시간) |
| `tests/auto/engine-check/` | 스스로 띄움 | — | `node tests/auto/engine-check/run.mjs` 자동의 예측 모델과 엔진 결과가 맞는지(p50 어긋남 0.02 안) |
| `tests/real/` | 5199 | — | 1차 때 실사진 탐색용 |
| `tests/redact/` | 5331(`REDACT_PORT`) | `REDACT_URL` | 아래 4절 |

기대 통과 수(4차 끝): integrate2 flow 45/45(scene 1600) · 46/46(nef 1600) · 44/44(scene 375), tools crop 51/51 · mask 47/47, export run 63/63(큰 사진을 빼면 57/57), redact flow 24/24 · stack 13/13 · queue 7/7.

## 4. 가리기 시험

```
# 모델 없이 되는 것
node node_modules/.bin/vite --config tests/redact/vite.config.ts
node tests/redact/flow.cjs      # 다섯 방식 · 표시만 · 실행 취소 · 돌리기 · 다시 열기
node tests/redact/stack.cjs     # 붙은 · 겹친 네모, 메우기 범위, 세기 바닥, 작은 그림
node tests/redact/touch.cjs     # 375 터치
node tests/redact/shots.cjs     # 화면

# 모델이 필요한 것 — 모델 파일(lama_fp32.onnx, 208MB)을 저장소 밖에 받아 두고 서버가 내주게 한다
REDACT_MODEL=<모델 파일 경로> VITE_LAMA_URL=/__lama/lama_fp32.onnx \
  node node_modules/.bin/vite --config tests/redact/vite.config.ts
node tests/redact/model.cjs [scene|6]    # 받기(진행률 · 취소) → 저장 → 세션 → 추론, 탭 메모리
node tests/redact/queue.cjs              # 모델과 다른 네모가 서로 기다리지 않는가, 결과를 기억하는가
node tests/redact/real4.cjs [fill|model] # 실사진(boxes.json 필요)
```

- 모델 파일은 저장소에 넣지 않는다. `REDACT_MODEL` 이 없으면 `/__lama/…` 가 404 다.
- `REDACT_COI=1` 로 띄우면 격리 머리글(COOP · COEP)이 붙어 스레드 여러 개로 잰다. `REDACT_SLOW=<바이트>` 는 천천히 보내 취소를 시험한다.
- 빌드 결과 확인: `VITE_LAMA_URL=/__lama/lama_fp32.onnx npx vite build --outDir <임시 폴더>` → `node tests/redact/dist.cjs <임시 폴더> <모델 파일>`.
- 탭 메모리는 `performance.memory` 가 워커를 못 봐서 프로세스 RSS 로 잰다.

## 5. 오래 걸리는 것

소프트웨어 렌더 기준이다.

| 무엇 | 걸리는 시간 |
|---|---|
| 모델 한 곳 추론 | 21~29초. 모델 준비 11~19초(페이지를 열 때마다) |
| `tests/redact/model.cjs 6`(실사진 모델 세 곳) | 70~87초 + 준비 |
| RAW 한 장 열기 | 4.5~10.5초 |
| RAW 원본 크기 내보내기 | 10~12초(4,470만 화소 24.7초). **줄인 크기도 같은 만큼** 걸린다(원본 크기로 그린 뒤 줄이므로) |
| `tests/upright/run.cjs` 실사진 7장 | 100초쯤 |
| `tests/integrate3/real.cjs` 7장 | 장마다 열기 9~10초 + 내보내기 4~9초 |
| `tests/export/run.cjs` 의 큰 사진 | `EXPORT_SKIP_BIG=1` 로 뺄 수 있다 |
| 개발 서버 첫 접속 | 의존성 최적화 때문에 한 번 멈추거나 새로 고쳐져 스크립트가 시간 초과될 수 있다. 다시 돌리면 통과 |

## 6. 겹쳐 돌리면 안 되는 것

- **같은 포트를 쓰는 묶음.** `tests/shell`(5193) ↔ `tests/decode` 빌드 preview(5193). `tests/decode` 개발(5192) ↔ 엔진 vitest(5192 — 비어 있지 않으면 다른 포트로 간다). `tests/export`(5197) ↔ `tests/engine/rawq/vite.app.config.mjs`(5197). `tests/integrate` 빌드(5196) ↔ `tests/engine/rawq/run.mjs`(5196). 대부분 `strictPort: true` 라 겹치면 서버가 안 뜬다.
- **같은 캐시 폴더.** 서버마다 `cacheDir` 가 따로다(`node_modules/.vite-<이름>`). 본 설정(`vite.config.ts`)을 여러 개 띄울 때는 `PHOTO_VITE_CACHE` 로 나눈다.
- **시간을 재는 시험.** 4코어에서 다른 무거운 일과 같이 돌리면 숫자가 크게 흔들린다(모델 추론 22초 → 34초, RAW 내보내기 10초 → 18초). 시간 · 프레임 틈 · 메모리를 재는 것(`model.cjs` · `queue.cjs` · `rawq3/time.mjs` · `ENGINE_PERF` · `integrate2/interactive.cjs`)은 혼자 돌린다.
- **전체 vitest 와 무거운 브라우저 시험.** `looks/resolve` 가 시간 초과로 떨어진 적이 있다.
- **`vite build` 와 다른 사람의 `dist/`.** 임시 `--outDir` 를 쓴다.
- 서버를 끌 때는 자기가 띄운 것만 PID 로 끈다. 이름으로 한꺼번에 끄면(`pkill -f …`) 다른 사람의 시험까지 꺼진다(개발 때 한 번 그랬을 수 있다).

## 7. 화면을 고쳤을 때

- 1600 · 1200 · 375px × 한 · 영으로 찍어 **직접 열어 본다**. 자동 검사(가로 넘침 · 잘린 글 · 콘솔 오류 0)만으로 끝내지 않는다. 묶음마다 `shots.cjs` · `screens.cjs` 가 있다.
- 영어 전환은 localStorage `hyeonsangsil.prefs`(JSON)에 넣는다. `hyeonsangsil.lang` 이 아니다.
- 터치는 CDP 흉내다. 실제 휴대폰 확인을 대신하지 못한다.

## 8. 고지 파일

의존 패키지를 바꾸면:

```
node tests/export/licenses.cjs           # public/licenses.txt 다시 만들기
node tests/export/licenses.cjs --check   # 그대로인지만
```

`tests/export/licenses.test.ts` 가 설치된 버전 · 글과 어긋나면 vitest 에서 실패한다.
