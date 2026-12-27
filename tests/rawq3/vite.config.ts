import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 3차 RAW 확인용 앱 서버 — 다른 파일이 바뀌어도 새로 고치지 않는다(고친 뒤에는 다시 띄운다)
//   node node_modules/.bin/vite --config tests/rawq3/vite.config.ts   →  INT_URL=http://localhost:5397/ node tests/integrate/raw.cjs
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-rawq3-app',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5397, strictPort: true, hmr: false, watch: null },
})
