// 스토어 읽기 훅 — 필요한 조각만 구독한다
import { useMemo } from 'react'
import { SLIDERS, type SliderSpec, defaultParams } from '../core/defaults'
import { orientedSize, outputSize, rotatedBounds, type Size } from '../core/geometry'
import { getAt } from '../core/params'
import type { EditParams, Geometry, ImageStats, ViewTransform } from '../core/types'
import { baseParams, useEditor } from './store'
import type { Doc } from './types'
import { toTransform } from './view'

const DEFAULTS: EditParams = defaultParams()
const PM100: SliderSpec = { min: -100, max: 100, step: 1, def: 0 }

/** 지금 문서 */
export const useDoc = (): Doc | null => useEditor((s) => s.docs.find((d) => d.id === s.currentId) ?? null)

/** 지금 편집값(문서가 없으면 기본값) */
export const useParams = (): EditParams => useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.params ?? DEFAULTS)

/** 경로의 값 하나. 예: useValue<number>('light.exposure') */
export function useValue<T = number>(path: string): T {
  return useEditor((s) => getAt(s.docs.find((d) => d.id === s.currentId)?.params ?? DEFAULTS, path) as T)
}

/** 분석값(아직이면 null) */
export const useStats = (): ImageStats | null => useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.stats ?? null)

/** 그림이 화면에 올라와 편집할 수 있는가 */
export const useImageReady = (): boolean =>
  useEditor((s) => {
    const d = s.docs.find((x) => x.id === s.currentId)
    return !!d && s.shownId === d.id && (d.status === 'ready' || d.status === 'preview')
  })

/** 경로들 가운데 바뀐 것이 있는가(구역 점) */
export const useChanged = (paths: string[]): boolean =>
  useEditor((s) => {
    const d = s.docs.find((x) => x.id === s.currentId)
    if (!d) return false
    const base = baseParams(d)
    return paths.some((path) => JSON.stringify(getAt(d.params, path)) !== JSON.stringify(getAt(base, path)))
  })

// 처음 값 기억(문서 성격이 같으면 다시 계산 안 함)
let baseMemo: { kind: Doc['kind']; linear: boolean; meta: Doc['meta']; base: EditParams } | null = null

/** 그 문서의 처음 편집값(RAW 는 세부가 0 이 아님) */
export function docBase(doc: Doc | null): EditParams {
  if (!doc) return baseParams(null)
  if (baseMemo && baseMemo.kind === doc.kind && baseMemo.linear === doc.linearSource && baseMemo.meta === doc.meta) return baseMemo.base
  baseMemo = { kind: doc.kind, linear: doc.linearSource, meta: doc.meta, base: baseParams(doc) }
  return baseMemo.base
}

/** 그 경로의 처음 값. 경로가 없으면 fallback */
export function useBaseValue(path: string, fallback: number): number {
  return useEditor((s) => {
    const v = getAt(docBase(s.docs.find((d) => d.id === s.currentId) ?? null), path)
    return typeof v === 'number' ? v : fallback
  })
}

/** 구역이 켜져 있는가(눈 단추) */
export const useEnabled = (paths: string[]): boolean =>
  useEditor((s) => {
    const d = s.docs.find((x) => x.id === s.currentId)
    return !d || !paths.some((x) => d.disabled.includes(x))
  })

/** 화면용 기하(자르기 도구에서는 그림 전체) — 스토어의 displayGeometry() 와 같은 값 */
export function useDisplayGeometry(): Geometry {
  const geometry = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.params.geometry ?? DEFAULTS.geometry)
  const tool = useEditor((s) => s.tool)
  const width = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.width ?? 0)
  const height = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.height ?? 0)
  return useMemo(() => {
    if (tool !== 'crop' || width === 0) return geometry
    const o = orientedSize(geometry, width, height)
    return { ...geometry, crop: rotatedBounds(o.width, o.height, geometry.straighten) }
  }, [geometry, tool, width, height])
}

/** 올라간 그림 크기(방향 잡기 전). 없으면 0 */
export function useSourceSize(): Size {
  const width = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.width ?? 0)
  const height = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.height ?? 0)
  return useMemo(() => ({ width, height }), [width, height])
}

/** 화면에 그리는 결과 그림 크기(화면용 기하) */
export function useOutSize(): Size {
  const geometry = useDisplayGeometry()
  const src = useSourceSize()
  return useMemo(() => (src.width === 0 ? { width: 1, height: 1 } : outputSize(geometry, src.width, src.height)), [geometry, src])
}

/** 지금 보기 틀 — 스토어의 viewTransform() 과 같은 값 */
export function useViewTransform(): ViewTransform {
  const view = useEditor((s) => s.view)
  const box = useEditor((s) => s.box)
  const tool = useEditor((s) => s.tool)
  const out = useOutSize()
  return useMemo(() => {
    void tool
    return toTransform(view, box, out, useEditor.getState().viewPad())
  }, [view, box, out, tool])
}

/** 슬라이더 범위. 'hsl.sat.3' · 'mono.mix.2' · 'masks.0.adj.exposure' · 'masks.1.feather' 도 찾는다 */
export function sliderSpec(path: string): SliderSpec {
  const direct = SLIDERS[path]
  if (direct) return direct
  if (path.startsWith('hsl.')) return SLIDERS['hsl.*']
  if (path.startsWith('mono.mix.')) return SLIDERS['mono.mix.*']
  const mask = /^masks\.\d+\.(?:adj\.)?(\w+)$/.exec(path)
  if (mask) return SLIDERS[`mask.${mask[1]}`] ?? SLIDERS['mask.*']
  return PM100
}
