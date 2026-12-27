import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 실파일 확인용 — 다른 파일이 바뀌어도 새로 고치지 않는다
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-real',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5199, strictPort: true, hmr: false, watch: null },
})
