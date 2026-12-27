// 가리기 워커 — 조각 계산과 모델(받기 · 준비 · 추론)을 화면 밖에서 한다.
// 화면 쪽이 둘을 띄운다: 빠른 방식용 하나, 모델용 하나(모델을 받거나 추론하는 동안에도 다른 네모가 바로 가려지게)
import { blurBox, fillPlain, modelFinish, modelPrepare, mosaicBox, solidBox, type Filled, type Region } from './ops'
import { cancelModel, inpaint, loadModel, modelReady } from './model'
import type { FromWorker, RedactJob, ToWorker } from './protocol'

const post = (m: FromWorker, transfer: Transferable[] = []): void => (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, transfer)

async function run(job: RedactJob): Promise<{ out: Filled; inferMs?: number }> {
  const reg: Region = { w: job.w, h: job.h, data: job.data }
  if (job.mode === 'blur') return { out: blurBox(reg, job.box, job.unit, job.strength, job.avoid) }
  if (job.mode === 'mosaic') return { out: mosaicBox(reg, job.box, job.unit, job.strength, job.avoid) }
  if (job.mode === 'solid') return { out: solidBox(reg, job.box, job.color, job.avoid) }
  if (job.mode === 'fill') return { out: fillPlain(reg, job.box, job.unit, job.seed, job.avoid) }
  if (!modelReady()) throw Object.assign(new Error('model: not ready'), { modelFailed: true })
  const input = modelPrepare(reg, job.box, job.unit, job.avoid)
  const t0 = performance.now()
  let output: Float32Array
  try {
    output = await inpaint(input.image, input.mask)
  } catch (err) {
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { modelFailed: true })
  }
  const inferMs = performance.now() - t0
  return { out: modelFinish(reg, job.box, job.unit, job.seed, input, output, job.avoid), inferMs }
}

// 한 번에 하나씩(추론이 겹치지 않게)
let chain: Promise<void> = Promise.resolve()

self.onmessage = (e: MessageEvent<ToWorker>): void => {
  const m = e.data
  if (m.type === 'model-cancel') {
    cancelModel()
    return
  }
  if (m.type === 'model-load') {
    chain = chain.then(() => loadModel(m.url, { cachedOnly: !!m.cachedOnly, wasmOnly: !!m.wasmOnly }, post))
    return
  }
  chain = chain.then(async () => {
    const t0 = performance.now()
    try {
      const { out, inferMs } = await run(m.job)
      post({ type: 'done', id: m.id, rgb: out.rgb, alpha: out.alpha, holeRatio: out.holeRatio, ms: performance.now() - t0, inferMs }, [out.rgb.buffer, out.alpha.buffer])
    } catch (err) {
      post({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err), modelFailed: !!(err as { modelFailed?: boolean }).modelFailed })
    }
  })
}
