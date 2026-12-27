// 디코더 시험용 개발 서버 — 다른 파일이 바뀌어도 새로 고치지 않는다
//   npx vite --config tests/decode/vite.dev.config.mjs   →  node tests/decode/run.cjs http://localhost:5194/tests/decode/harness.html
import { defineConfig } from 'vite'

export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-decode',
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5194, strictPort: true, hmr: false, watch: null },
})
