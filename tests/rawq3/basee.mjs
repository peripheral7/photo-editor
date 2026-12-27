// 앱과 같은 길(내장 미리보기에 맞춘 기본 밝기)로 푼 baseExposure · whiteLevel
import { join } from 'node:path'
import { BIG, SET } from './paths.mjs'

const FILES = [join(BIG, 'MCG_4583.NEF'), ...['1', '2', '3', '4', '5', '6'].map((n) => join(SET, `${n}.NEF`))]

export default async (ctx) => {
  const out = {}
  for (const f of FILES) {
    await ctx.setFile(f)
    const r = await ctx.ev(`(async () => {
      const { decoder } = await import('/src/decode/index.ts')
      const img = await decoder.decode(document.getElementById('file').files[0], { onPreview: () => {} })
      return { baseExposure: img.baseExposure, whiteLevel: img.whiteLevel, iso: img.meta.iso }
    })()`)
    out[f.split('/').pop()] = r
    console.log(f.split('/').pop(), JSON.stringify(r))
  }
  ctx.json('base-exposure', out)
}
