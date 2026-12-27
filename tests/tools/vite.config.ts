import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 자르기 · 부분 보정 확인용 — 다른 파일이 바뀌어도 화면을 새로 고치지 않는다(고친 파일은 다음에 열 때 반영)
export default defineConfig({
  root: '.',
  base: './',
  cacheDir: 'node_modules/.vite-tools',
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5227, strictPort: true, hmr: false },
})
