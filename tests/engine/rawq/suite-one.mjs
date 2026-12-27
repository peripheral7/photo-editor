// 엔진 시험 하나만 돌려 결과를 찍는다:  node tests/engine/rawq/run.mjs tests/engine/rawq/suite-one.mjs <이름>
export default async (ctx) => {
  const r = await ctx.ev(`window.S.${ctx.tag}()`)
  console.log(JSON.stringify(r, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1))
}
