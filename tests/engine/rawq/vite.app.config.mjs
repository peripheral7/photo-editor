// RAW 품질 통합 확인용 앱 서버 — 다른 파일이 바뀌어도 새로 고치지 않는다
//   node node_modules/.bin/vite --config tests/engine/rawq/vite.app.config.mjs   →  INT_URL=http://localhost:5197/ node tests/integrate/raw.cjs
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-rawq-app',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5197, strictPort: true, hmr: false, watch: null },
})
