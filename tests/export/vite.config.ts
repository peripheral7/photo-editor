import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 내보내기 · 프리셋 확인용 — 다른 파일이 바뀌어도 새로 고치지 않는다
//   npx vite --config tests/export/vite.config.ts
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-export',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5197, strictPort: true, hmr: false, watch: null },
})
