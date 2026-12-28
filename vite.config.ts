import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** libraw.js 가 스레드용으로 자기 자신을 워커로 띄우는 줄 — 스레드를 만들지 않으므로 빼서 같은 조각이 두 번 묶이지 않게 한다 */
const LIBRAW_THREAD_WORKER = 'new Worker(new URL("libraw.js",import.meta.url),{type:"module",name:"em-pthread"})'

function dropLibrawThreadWorker(): Plugin {
  return {
    name: 'hyeonsangsil:libraw-thread-worker',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replace(/\\/g, '/').includes('libraw-wasm/dist/libraw.js')) return null
      if (!code.includes(LIBRAW_THREAD_WORKER)) {
        this.warn('libraw.js 의 스레드 워커 줄을 찾지 못함 — 조각이 둘로 묶일 수 있다')
        return null
      }
      return { code: code.replace(LIBRAW_THREAD_WORKER, '(()=>{throw new Error("libraw: thread worker is not bundled")})()'), map: null }
    },
  }
}

/** 설치 때 미리 넣는 파일 크기 한도 — 넘는 것(메우기 모델 실행기)은 처음 쓸 때 캐시 */
const SW_PRECACHE_MAX_BYTES = 4 * 1024 * 1024
const SW_FILE = 'sw.js'
const SW_BUILD_MARK = '__BUILD__'
const SW_LIST_MARK = '/*PRECACHE*/ []'

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]))
}

/** 빌드 결과의 sw.js 에 빌드 해시 · 미리 넣을 파일 목록을 써 넣는다 */
function stampServiceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'hyeonsangsil:stamp-sw',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir)
    },
    closeBundle() {
      const swPath = join(outDir, SW_FILE)
      const source = readFileSync(swPath, 'utf8')
      if (!source.includes(SW_BUILD_MARK) || !source.includes(SW_LIST_MARK)) throw new Error('sw.js 에 빌드 표시(__BUILD__ · PRECACHE)가 없음')
      const files = listFiles(outDir)
        .map((file) => ({ file, path: relative(outDir, file).replace(/\\/g, '/') }))
        .filter((f) => f.path !== SW_FILE)
        .sort((a, b) => (a.path < b.path ? -1 : 1))
      const hash = createHash('sha256').update(source)
      for (const f of files) hash.update(f.path).update(readFileSync(f.file))
      const list = files.filter((f) => f.path !== 'index.html' && statSync(f.file).size <= SW_PRECACHE_MAX_BYTES).map((f) => f.path)
      writeFileSync(swPath, source.replace(SW_BUILD_MARK, hash.digest('hex').slice(0, 12)).replace(SW_LIST_MARK, JSON.stringify(list)))
    },
  }
}

// 정적 사이트 — 사진은 기기 안에서만 처리
export default defineConfig({
  base: './',
  cacheDir: process.env.PHOTO_VITE_CACHE ?? 'node_modules/.vite',
  plugins: [react(), dropLibrawThreadWorker(), stampServiceWorker()],
  worker: { format: 'es', plugins: () => [dropLibrawThreadWorker()] },
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5183, strictPort: false },
  preview: { port: 5184 },
})
