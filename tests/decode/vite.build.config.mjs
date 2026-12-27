// 디코더 시험 페이지만 빌드한다 — 워커 · wasm 경로가 빌드 결과에서도 풀리는지 확인용
//   npx vite build --config tests/decode/vite.build.config.mjs
//   npx vite preview --config tests/decode/vite.build.config.mjs
// 설정은 vite.config.ts 와 같게 둔다(base · worker · target)
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const at = (rel) => fileURLToPath(new URL(rel, import.meta.url))

export default defineConfig({
  root: at('.'),
  base: './',
  cacheDir: at('../../node_modules/.vite-decode-build'),
  publicDir: false,
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: at('../out/decode-build'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: at('./harness.html') },
  },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  preview: { port: 5193, strictPort: true },
})
