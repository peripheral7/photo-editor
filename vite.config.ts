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

// 정적 사이트 — 사진은 기기 안에서만 처리
export default defineConfig({
  base: './',
  cacheDir: process.env.PHOTO_VITE_CACHE ?? 'node_modules/.vite',
  plugins: [react(), dropLibrawThreadWorker()],
  worker: { format: 'es', plugins: () => [dropLibrawThreadWorker()] },
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5183, strictPort: false },
  preview: { port: 5184 },
})
