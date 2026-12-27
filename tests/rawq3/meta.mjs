// LibRaw 가 알려 주는 검정 · 포화(받침을 쓸 수 있는 형식인지 보기)
import { join } from 'node:path'
import { ASSETS, BIG, BIG_DNG, SET } from './paths.mjs'

const FILES = [join(SET, '2.NEF'), join(SET, '6.NEF'), BIG_DNG, join(ASSETS, 'scene.dng'), join(ASSETS, 'ramp.dng'), join(ASSETS, 'rot.dng'), join(ASSETS, 'nopv.dng')]

export default async (ctx) => {
  for (const f of FILES) {
    await ctx.setFile(f)
    const r = await ctx.ev(`(async () => {
      const wasm = (await import('/node_modules/libraw-wasm/dist/libraw.wasm?url')).default
      const m = await import('/node_modules/libraw-wasm/dist/libraw.js')
      window.__lr ??= await m.default({ locateFile: (n) => (n.endsWith('.wasm') ? wasm : n), print() {}, printErr() {} })
      const bytes = new Uint8Array(await document.getElementById('file').files[0].arrayBuffer())
      const raw = new window.__lr.LibRaw()
      raw.open(bytes, { useCameraWb: true, outputColor: 0, outputBps: 16, gamm: [1, 1, 0, 0, 0, 0], noAutoBright: true, highlight: 1, userQual: 3, halfSize: true })
      const md = raw.metadata(true)
      const c = md.color_data
      const pick = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => typeof v === 'number' || (Array.isArray(v) && v.length <= 12 && typeof v[0] === 'number')))
      const out = { make: md.camera_make, model: md.camera_model, keys: Object.keys(c).join(','), nums: pick(c), dng: c.dng_levels ? pick(c.dng_levels) : null }
      raw.delete()
      return out
    })()`)
    console.log(f.split('/').pop(), JSON.stringify(r))
  }
}
