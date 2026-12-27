// 실사진 분석 그림(git 밖)으로 자동 값을 찍어 본다 — AUTO3_CASES=<폴더> 가 있을 때만 돈다
import { describe, expect, it } from 'vitest'
import { analyze, AUTO_CONCEPTS, autoAdjust, predict } from '../../src/auto'
import type { Stats } from '../../src/auto'
import type { AnalysisImage, ImageMeta } from '../../src/core/types'

// 타입 선언 없이 node 모듈을 쓴다(@types/node 없음)
const fs: { existsSync(p: string): boolean; readdirSync(p: string): string[]; readFileSync(p: string, enc: 'utf8'): string } = await import(/* @vite-ignore */ 'node:' + 'fs')

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const DIR = env.AUTO3_CASES ?? ''
const ONLY = env.AUTO3_CONCEPTS?.split(',')

interface Case {
  width: number
  height: number
  whiteLevel: number
  meta: ImageMeta
  data: string
}

function load(file: string): { img: AnalysisImage; meta: ImageMeta; white: number } {
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Case
  const bytes = Uint8Array.from(atob(c.data), (ch) => ch.charCodeAt(0))
  const u = new Uint16Array(bytes.buffer)
  const data = new Float32Array(u.length)
  for (let i = 0; i < u.length; i++) data[i] = (u[i] / 65535) ** 2 * c.whiteLevel
  return { img: { width: c.width, height: c.height, data }, meta: c.meta, white: c.whiteLevel }
}

const b255 = (v: number): string => (v * 255).toFixed(0).padStart(3)

describe.skipIf(!DIR || !fs.existsSync(DIR))('실사진 표', () => {
  it('컨셉별 값', () => {
    const lines: string[] = []
    for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json')).sort()) {
      const { img, meta, white } = load(`${DIR}/${f}`)
      const st = analyze(img, { meta, linearSource: true, whiteLevel: white }) as Stats
      const a = predict(st)!
      const sc = Object.entries(st.scores)
        .filter(([, v]) => v > 0.005)
        .map(([k, v]) => `${k} ${v.toFixed(2)}`)
        .join(' ')
      lines.push(`== ${f.replace('.json', '')}  기본 ${b255(a.p05)}/${b255(a.p50)}/${b255(a.p95)} mid ${a.mid.toFixed(3)}  ${sc}  sceneEv ${typeof st.sceneEv === 'number' ? st.sceneEv.toFixed(1) : '-'}`)
      for (const c of AUTO_CONCEPTS) {
        if (ONLY && !ONLY.includes(c.id)) continue
        const p = autoAdjust(st, c.id, { meta, linearSource: true })
        const l = p.light!
        const b = predict(st, p)!
        const s = (v: number | undefined, w = 4): string => ((v ?? 0) > 0 ? '+' : '') + String(v ?? 0).padStart(0) + ''.padEnd(Math.max(0, w - String(v ?? 0).length - ((v ?? 0) > 0 ? 1 : 0)))
        lines.push(
          `  ${c.id.padEnd(10)} ev ${s(l.exposure, 6)} c ${s(l.contrast)} hl ${s(l.highlights)} sh ${s(l.shadows)} w ${s(l.whites)} b ${s(l.blacks)} → ${b255(b.p05)}/${b255(b.p50)}/${b255(b.p95)}  ×${(b.p50 / a.p50).toFixed(2)}  nr ${p.detail?.noise}`,
        )
        expect(Number.isFinite(l.exposure)).toBe(true)
      }
    }
    console.log(lines.join('\n'))
  })
})
