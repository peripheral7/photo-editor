// 오픈소스 고지 만들기: node_modules 의 package.json · LICENSE 파일 → public/licenses.txt
//   node tests/export/licenses.cjs            (의존 패키지 버전이 바뀌면 다시 돌린다)
//   node tests/export/licenses.cjs --check    (지금 파일이 그대로인지만 본다)
// 라이선스 글은 파일을 그대로 옮긴다. 패키지에 없는 글은 없다고 적는다(지어내지 않는다)
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'public', 'licenses.txt')
const RULE = '='.repeat(72)
const LINE = '-'.repeat(72)

/** 결과물에 들어가는 패키지. file = 패키지 안 라이선스 글(없으면 null), notes = 확인한 것 · 못 한 것 */
const PACKAGES = [
  { name: 'react', use: '화면', file: 'LICENSE' },
  { name: 'react-dom', use: '화면', file: 'LICENSE' },
  { name: 'scheduler', use: '화면(react-dom 이 쓴다)', file: 'LICENSE' },
  { name: 'zustand', use: '상태', file: 'LICENSE' },
  { name: 'exifr', use: '촬영 정보 읽기', file: 'LICENSE' },
  {
    name: 'pretendard',
    use: '글꼴(Pretendard Variable)',
    file: 'dist/LICENSE.txt',
  },
  {
    name: 'libheif-js',
    use: 'HEIC · HEIF 풀기(libheif-wasm/libheif-bundle.mjs)',
    file: 'libheif-wasm/LICENSE',
    notes: [
      '확인: 아래 글은 패키지의 libheif-wasm/LICENSE 그대로다(libheif 의 LGPL-3.0 · GPL-3.0 · 예제의 MIT 글이 들어 있다).',
      '확인: 우리가 쓰는 libheif-wasm/libheif-bundle.mjs 에 든 wasm 은 libheif-wasm/libheif.wasm 과 바이트가 같고, 그 안에 "libde265" 문자열이 있다(HEVC 디코더 libde265 가 함께 묶여 있다는 뜻으로 읽었다).',
      '확인 못 함: libde265 의 라이선스 글은 패키지에 없다. libde265 프로젝트는 LGPL-3.0 으로 배포한다고 밝힌다 — 원문 https://github.com/strukturag/libde265 (COPYING).',
      '원본: https://github.com/strukturag/libheif · 묶음: https://github.com/catdad-experiments/libheif-js',
    ],
  },
  {
    name: 'libraw-wasm',
    use: 'RAW 풀기(LibRaw 를 WebAssembly 로 묶은 것)',
    file: null,
    notes: [
      '확인: package.json 의 license 는 "ISC" 다.',
      '확인: 패키지에 라이선스 글이 없다(든 것: dist/ · package.json · readme.md).',
      '확인: dist/libraw.wasm 안에 "LibRaw" 문자열이 있다.',
      '확인 못 함(패키지 안에서): LibRaw 의 라이선스. LibRaw 프로젝트는 LGPL-2.1 또는 CDDL-1.0 가운데 골라 쓰는 조건으로 배포한다고 밝힌다 — 원문 https://www.libraw.org/ · https://github.com/LibRaw/LibRaw (LICENSE.LGPL · LICENSE.CDDL).',
      '확인: dist/libraw.wasm 안에 "Copyright (C) 2024, Thomas G. Lane, Guido Vollbeding" 문자열이 있다(Independent JPEG Group 의 libjpeg 가 함께 묶여 있다는 뜻으로 읽었다).',
      '확인 못 함: libjpeg 의 라이선스 글은 패키지에 없다 — 원문 https://www.ijg.org/ (README). This software is based in part on the work of the Independent JPEG Group.',
      '묶음: https://github.com/ybouane/LibRaw-Wasm',
    ],
  },
  ...['onnxruntime-web', 'onnxruntime-common'].map((name) => ({
    name,
    use: name === 'onnxruntime-web' ? '가리기의 「모델로 메우기」(ONNX Runtime 을 WebAssembly 로 묶은 것)' : '가리기의 「모델로 메우기」(onnxruntime-web 이 쓴다)',
    file: null,
    notes: [
      '확인: package.json 의 license 는 "MIT" 다.',
      '확인: 패키지에 라이선스 글이 없다(LICENSE · COPYING 파일 없음).',
      '확인 못 함(패키지 안에서): 라이선스 글 원문 — 저장소 https://github.com/microsoft/onnxruntime 의 LICENSE.',
    ],
  })),
]

/** 패키지가 아닌 것(결과물에 넣지 않고 쓸 때 받는 것) */
const EXTRAS = [
  {
    title: '메우기 모델(LaMa ONNX) — 결과물에 넣지 않아요',
    lines: [
      '쓰는 곳: 가리기의 「모델로 메우기」. 사용자가 「모델 받기」를 누를 때에만 아래 주소에서 내려받아 브라우저에 저장해요.',
      '주소: https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx',
      '- 확인 못 함: 이 모델 파일의 라이선스 글. 배포 쪽(https://huggingface.co/Carve/LaMa-ONNX)과 원 모델(https://github.com/advimman/lama)의 조건을 따로 확인해야 한다.',
    ],
  },
]

/** 만들 때만 쓰는 도구 — 결과물에 라이브러리로 들어가지 않는다 */
const TOOLS = ['vite', '@vitejs/plugin-react', 'typescript', 'vitest']

const pkg = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8'))
const repoOf = (p) => (typeof p.repository === 'string' ? p.repository : (p.repository && p.repository.url) || '')

function build() {
  const out = []
  out.push('현상실 — 오픈소스 고지 (Open-source notices)')
  out.push('')
  out.push('이 앱의 결과물에 들어가는 오픈소스와 그 라이선스 글이에요.')
  out.push('이름 · 버전 · 라이선스 표기는 node_modules 의 package.json 에서, 글은 각 패키지에 든 파일에서 그대로 옮겼어요.')
  out.push('패키지에 글이 없는 것은 없다고 적고, 확인한 것과 확인하지 못한 것을 나눠 적었어요.')
  out.push('')
  out.push('목록')
  const rows = PACKAGES.map((it) => ({ ...it, p: pkg(it.name) }))
  rows.forEach((r, i) => out.push(`  ${String(i + 1).padStart(2)}. ${r.name} ${r.p.version} — ${r.p.license} — ${r.use}`))
  out.push('')
  out.push('만들 때만 쓰는 도구(결과물에 라이브러리로 넣지 않아요)')
  for (const name of TOOLS) {
    const p = pkg(name)
    out.push(`  - ${name} ${p.version} — ${p.license}`)
  }
  out.push('')
  for (const r of rows) {
    out.push(RULE)
    out.push(`${r.name} ${r.p.version}`)
    out.push(`라이선스 표기(package.json): ${r.p.license}`)
    const repo = repoOf(r.p)
    if (repo) out.push(`저장소(package.json): ${repo}`)
    out.push(`쓰는 곳: ${r.use}`)
    for (const n of r.notes ?? []) out.push(`- ${n}`)
    if (r.file) {
      out.push(`글: node_modules/${r.name}/${r.file} 그대로`)
      out.push(LINE)
      out.push(fs.readFileSync(path.join(ROOT, 'node_modules', r.name, r.file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+$/, ''))
    } else {
      out.push('글: 패키지에 라이선스 글이 없음')
    }
    out.push('')
  }
  for (const x of EXTRAS) {
    out.push(RULE)
    out.push(x.title)
    for (const l of x.lines) out.push(l)
    out.push('')
  }
  return out.join('\n')
}

const text = build()
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''
  if (cur !== text) {
    console.error('public/licenses.txt 가 node_modules 와 달라요. node tests/export/licenses.cjs 로 다시 만들어 주세요.')
    process.exit(1)
  }
  console.log('public/licenses.txt 그대로')
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, text)
  console.log(`${path.relative(ROOT, OUT)} ${text.length}자 · ${PACKAGES.length}개`)
}
