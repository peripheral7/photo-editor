import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 3차 통합 확인용 — 고친 뒤에는 서버를 다시 띄운다
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-integrate3',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5313, strictPort: true, hmr: false, watch: null },
})
