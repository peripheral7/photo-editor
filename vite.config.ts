import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 정적 사이트 — 사진은 기기 안에서만 처리
export default defineConfig({
  base: './',
  cacheDir: process.env.PHOTO_VITE_CACHE ?? 'node_modules/.vite',
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  server: { port: 5183, strictPort: false },
  preview: { port: 5184 },
})
