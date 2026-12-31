# 현상실 MCP 서버

Claude(Claude Desktop · Claude Code)에 연결해 「이 폴더의 NEF 를 균형으로 자동조정해서 긴 변 2000 JPEG 로 내보내 줘」 같은 일을 시키는 로컬 서버예요. 편집 엔진(WebGL2)을 내 컴퓨터의 headless Chromium 에서 돌리고, 사진은 컴퓨터 밖으로 나가지 않아요.

## 설치

Node 20 이상이 필요해요. 저장소 맨 위 폴더와 `mcp/` 두 곳에 설치해요(엔진이 앱 소스 `../src` 를 그대로 묶어요).

```bash
cd photo-editor
npm install                      # 앱(엔진 소스)의 의존성
cd mcp
npm install                      # 서버 의존성
npx playwright install chromium  # 엔진을 돌릴 Chromium
npm run build                    # 엔진 쪽을 mcp/dist 로 묶기
```

한 줄로는 `cd photo-editor/mcp && npm run setup`. 앱 소스를 새로 받으면 `npm run build` 를 다시 돌려요.

## 연결

### Claude Desktop

설정 → 개발자 → 구성 편집을 눌러 `claude_desktop_config.json` 에 아래 내용을 더하고 앱을 다시 켜요.

```json
{
  "mcpServers": {
    "hyeonsangsil": {
      "command": "node",
      "args": ["C:\\Users\\me\\photo-editor\\mcp\\server.mjs"],
      "env": { "HYEONSANGSIL_ROOTS": "C:\\Users\\me\\Pictures;D:\\Photos" }
    }
  }
}
```

macOS 는 `"args": ["/Users/me/photo-editor/mcp/server.mjs"]`, `"HYEONSANGSIL_ROOTS": "/Users/me/Pictures:/Volumes/Photos"`.

### Claude Code

```bash
# macOS · Linux
claude mcp add --scope user --env HYEONSANGSIL_ROOTS=/Users/me/Pictures hyeonsangsil -- node /Users/me/photo-editor/mcp/server.mjs
# Windows(PowerShell)
claude mcp add --scope user --env HYEONSANGSIL_ROOTS=C:\Users\me\Pictures hyeonsangsil -- node C:\Users\me\photo-editor\mcp\server.mjs
```

## 환경변수

| 이름 | 뜻 |
|---|---|
| `HYEONSANGSIL_ROOTS` | 이 폴더들 안에서만 읽고 써요(Windows 는 `;`, 그 밖은 `:` 로 나눔). 없으면 제한 없음 |
| `HYEONSANGSIL_SOFTWARE_GL=1` | 그래픽 카드 없이 소프트웨어로 그려요. WebGL2 가 안 되면 서버가 스스로 이 방식으로 다시 띄워요 |
| `HYEONSANGSIL_CHROMIUM` | 쓸 Chromium · Chrome 실행 파일 경로 |
| `HYEONSANGSIL_CHANNEL` | Playwright 채널(`chrome` · `msedge` · `chromium`) |
| `HYEONSANGSIL_TIMEOUT_MS` | 사진 한 장을 기다리는 끝(기본 600000) |

## 도구

| 도구 | 하는 일 |
|---|---|
| `list_options` | 자동조정 콘셉트 · 필터 · 내보내기 형식 · 크기 방식 · 조정 범위 목록 |
| `inspect_photo {path}` | 크기 · 형식 · 촬영 정보 · 위치 정보 유무(좌표는 돌려주지 않음) · 밝기 분포 |
| `edit_photo {path, output?, auto?, look?, adjust?, grain?, geometry?, export?}` | 한 장을 고쳐 새 파일로 저장. `output` 이 없으면 원본 옆 `<이름>_edit.<확장자>` |
| `batch_edit {paths 또는 folder + pattern, output_dir?, …}` | 여러 장을 같은 설정으로. 파일별 결과 · 실패 까닭 |
| `preview_photo {path, …}` | 긴 변 1024 이하 JPEG 그림을 돌려줘 Claude 가 결과를 봄(파일은 쓰지 않음) |

- `auto`: `{concept, strength}` · `look`: `{id, amount}` · `adjust`: `{wb, light, presence, detail, effects}` · `grain`: `{amount, size, rough, color}`
- `geometry`: `{rotate90, flip_h, flip_v, straighten, vertical, horizontal, upright: level|auto, crop_aspect}`
- `export`: `{format: jpeg|png|webp, quality, size: {mode: original|long_edge|short_edge|width|height|percent|megapixels|pixels, …}, strip_gps(기본 true), keep_exif(기본 true)}`

값의 목록과 범위는 앱 소스에서 가져오니 `list_options` 로 확인해요.

## 지키는 것

- 원본은 바꾸지 않고, 같은 이름의 파일이 있으면 덮어쓰지 않고 번호를 붙여요.
- 경로는 절대 경로만 받아요. 위치 정보는 기본으로 빼요.
- 엔진 쪽은 `127.0.0.1` 의 임시 포트에서만 열고, 그 밖의 주소로 가는 요청은 끊어요.

## 한계

- 처음 부를 때 브라우저를 띄워요. 큰 RAW 는 한 장에 몇 초에서 수십 초가 걸려요(소프트웨어 그리기면 더 오래).
- 한 번에 한 장씩 처리해요. 아주 많은 장수는 나눠서 시키는 편이 좋아요(클라이언트의 도구 시간 제한).
- 가리기 · 모델로 메우기, 부분 보정, 곡선 · 색상별 조정 · LUT 는 받지 않아요.
- AVIF 저장은 Chromium 이 만들지 못해 빠져요. 촬영 정보는 JPEG 에만 넣어요.
- RAW 의 위치 정보는 결과에 옮기지 않아요(`strip_gps: false` 여도).
- 텍스처 한계보다 큰 사진은 줄여서 열어요(`inspect_photo` 의 `original_width`).

## 시험

```bash
npm test   # test/smoke.mjs: 서버를 띄워 도구를 불러 보고 결과 파일을 검사(결과는 test/out/)
```
