// 기본 톤: 합성 RAW(scene.dng) · 회색 계단/구름(합성 선형) · ramp.dng 의 기본 모습과 노출 −2
import { RAMP, SCENE_DNG } from './paths.mjs'

export default async (ctx) => {
  await ctx.setFile(SCENE_DNG)
  const info = await ctx.ev('window.E.loadFile()')
  console.log('scene.dng', info.baseExposure, info.whiteLevel)
  ctx.png('tone-scene', await ctx.ev('window.E.toUrl(window.E.thumb({}, 900))'))
  await ctx.ev('window.E.loadLinear(1200, 800, 4, 2)')
  ctx.png('tone-linear', await ctx.ev('window.E.toUrl(window.E.thumb({}, 1200))'))
  ctx.png('tone-linear-ev-2', await ctx.ev('window.E.toUrl(window.E.thumb({ light: { exposure: -2 } }, 1200))'))
  await ctx.setFile(RAMP)
  const r = await ctx.ev('window.E.loadFile()')
  console.log('ramp.dng', r.baseExposure, r.whiteLevel, r.width, r.height)
  ctx.png('tone-ramp', await ctx.ev('window.E.toUrl(window.E.thumb({}, 1024))'))
  ctx.png('tone-ramp-ev-2', await ctx.ev('window.E.toUrl(window.E.thumb({ light: { exposure: -2 } }, 1024))'))
  ctx.png('tone-ramp-hl-100', await ctx.ev('window.E.toUrl(window.E.thumb({ light: { highlights: -100 } }, 1024))'))
}
