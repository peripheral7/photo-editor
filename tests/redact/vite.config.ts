import fs from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// 가리기 확인용 — 고친 뒤에는 서버를 다시 띄운다.
//   REDACT_MODEL=/어디/lama_fp32.onnx VITE_LAMA_URL=/__lama/lama_fp32.onnx REDACT_COI=1 node node_modules/.bin/vite --config tests/redact/vite.config.ts
// REDACT_MODEL: 모델 파일을 /__lama/ 로 내준다(저장소에 넣지 않는다). REDACT_COI=1: 격리 머리글(스레드 측정용)
function serveModel(): Plugin {
  const file = process.env.REDACT_MODEL
  return {
    name: 'redact:model',
    configureServer(server) {
      server.middlewares.use('/__lama/lama_fp32.onnx', (req, res) => {
        if (!file || !fs.existsSync(file)) {
          res.statusCode = 404
          res.end()
          return
        }
        const slow = Number(process.env.REDACT_SLOW || 0)
        res.setHeader('content-type', 'application/octet-stream')
        res.setHeader('content-length', String(fs.statSync(file).size))
        const stream = fs.createReadStream(file, { highWaterMark: slow > 0 ? slow : 1 << 20 })
        if (slow > 0) {
          // 취소 시험용: 천천히 보낸다
          stream.on('data', () => {
            stream.pause()
            setTimeout(() => stream.resume(), 50)
          })
        }
        req.on('close', () => stream.destroy())
        stream.pipe(res)
      })
    },
  }
}

const coi = process.env.REDACT_COI === '1' ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : undefined

export default defineConfig({
  root: '.',
  base: './',
  cacheDir: process.env.REDACT_CACHE || 'node_modules/.vite-redact',
  plugins: [react(), serveModel()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm', 'onnxruntime-web'] },
  server: { port: Number(process.env.REDACT_PORT || 5331), strictPort: true, hmr: false, watch: null, headers: coi },
})
