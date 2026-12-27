import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 자동 · 필터 · 히스토그램 화면 확인용 — 다른 파일이 바뀌어도 새로 고치지 않는다
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-autolooks',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5247, strictPort: true, hmr: false, watch: null },
})
