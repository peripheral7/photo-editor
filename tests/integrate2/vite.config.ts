import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 2차 통합 확인용 — 새로 고칠 때만 바뀐 파일을 읽는다
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-integrate2',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5295, strictPort: true, hmr: false },
})
