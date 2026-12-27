// LibRaw(wasm) 로 RAW 풀기 — 워커 안에서만 부른다(푸는 동안 그 스레드는 멈춘다)
import wasmUrl from 'libraw-wasm/dist/libraw.wasm?url'
import type { ImageMeta } from '../core/types'
import { developCamera, OUT_BLACK, pedestalFor, pedestalOut, suppressHotPixels } from './develop'
import { asShotKelvin, estimateBaseExposure, lumaSamplesU16, type BaseExposure, type Percentiles } from './exposure'
import { unixToLocalIso } from './meta'
import { DecodeError } from './protocol'
import { fitEdge, shrinkArea } from './resize'

// ───────── libraw-wasm 1.6 이 내보내는 모양 가운데 쓰는 것 ─────────
interface RawColorData {
  cam_mul?: number[]
  pre_mul?: number[]
  rgb_cam?: number[][]
  black?: number
  maximum?: number
  dng_levels?: { baseline_exposure?: number }
}

interface RawMetadata {
  width: number
  height: number
  flip: number
  camera_make?: string
  camera_model?: string
  iso_speed?: number
  shutter?: number
  aperture?: number
  focal_len?: number
  timestamp?: number
  colors?: number
  color_data?: RawColorData
  lens?: { Lens?: string }
}

interface RawImage {
  width: number
  height: number
  colors: number
  bits: number
  data: Uint16Array | Uint8Array
}

interface RawThumb {
  width: number
  height: number
  format: 'jpeg' | 'bitmap' | 'unknown'
  data: Uint8Array
}

interface LibRawInstance {
  open(bytes: Uint8Array, settings: Record<string, unknown>): void
  metadata(full: boolean): RawMetadata | undefined
  imageData(): RawImage | undefined
  thumbnailData(): RawThumb | undefined
  delete(): void
}

interface LibRawModule {
  LibRaw: new () => LibRawInstance
}

/**
 * LibRaw 설정(libraw-wasm 1.6 기준)
 * - gamm 은 여섯 칸이어야 먹는다(두 칸이면 무시되고 BT.709 곡선이 걸린다). [1, 1, …] = 선형
 * - outputColor 0 = 카메라 원색(화이트밸런스만 걸림). sRGB 행렬과 하이라이트는 develop.ts 가 한다
 * - highlight 1 = 자르지 않기. 배율이 가장 큰 채널의 포화가 65535 → 다른 채널은 그 아래에서 넘친다
 * - expShift 는 쓰지 않는다: 값만 줄고 넘친 곳은 그대로라 여유가 생기지 않는다
 * - adjustMaximumThr 는 기본값(0.75): 실제 포화가 명목값보다 낮은 카메라에서 넘친 곳을 놓치지 않는다
 * - userBlack: 검정을 덜 빼고 푼다(검정 받침) — LibRaw 는 검정을 뺀 뒤 0 에서 잘라 어두운 곳 노이즈가 한쪽만 남는다
 */
const settings = (half: boolean, userBlack = -1): Record<string, unknown> => ({
  ...(userBlack >= 0 ? { userBlack } : {}),
  useCameraWb: true,
  useAutoWb: false,
  outputColor: 0,
  outputBps: 16,
  gamm: [1, 1, 0, 0, 0, 0],
  noAutoBright: true,
  highlight: 1,
  userQual: 3,
  userFlip: -1,
  halfSize: half,
})

/** wasm 메모리가 이보다 커졌으면 워커를 새로 띄워 돌려받는다(줄어들지 않는다) */
const RECYCLE_BYTES = 512 * 1024 * 1024
/** 온 크기로 풀 때 wasm 이 쓰는 양(화소당 바이트: 센서 2 + 네 채널 8 + 결과 6) */
const BYTES_PER_PIXEL = 16
/** wasm 메모리 한도(2GB)에 못 미치게 잡은 선 — 넘을 것 같으면 반 크기로 푼다 */
const FULL_SIZE_BUDGET = 1.7e9
/** 실패했을 때 wasm 메모리가 이보다 크면 메모리 부족으로 본다 */
const NEAR_LIMIT_BYTES = 1.5e9

/** 모듈 기본값과 같은 크기(256MB 로 시작, 2GB 까지) — 직접 만들어 넘겨야 얼마나 커졌는지 볼 수 있다 */
const WASM_PAGES = { initial: 4096, maximum: 32768 }

let modPromise: Promise<LibRawModule> | null = null
let memory: WebAssembly.Memory | null = null
const stderr: string[] = []

function makeMemory(): WebAssembly.Memory | null {
  try {
    // libraw-wasm 은 스레드용으로 빌드돼 공유 메모리를 요구한다(스레드는 만들지 않는다 — 교차 출처 격리 없이 돈다)
    return new WebAssembly.Memory({ ...WASM_PAGES, shared: true })
  } catch {
    return null
  }
}

function load(): Promise<LibRawModule> {
  if (!modPromise) {
    memory = makeMemory()
    modPromise = import('libraw-wasm/dist/libraw.js')
      .then((m) =>
        m.default({
          ...(memory ? { wasmMemory: memory } : {}),
          locateFile: (name: string) => (name.endsWith('.wasm') ? wasmUrl : name),
          print: () => {},
          printErr: (line: string) => {
            if (stderr.length < 32) stderr.push(String(line))
          },
        }),
      )
      .then((mod) => mod as LibRawModule)
    modPromise.catch(() => {
      modPromise = null
    })
  }
  return modPromise
}

/** 푼 뒤 워커를 버려야 할 만큼 wasm 메모리가 커졌는가 */
export function rawHeapIsLarge(): boolean {
  return !!modPromise && !!memory && memory.buffer.byteLength > RECYCLE_BYTES
}

/** LibRaw 를 띄웠는가(띄우면 256MB 를 잡아 둔다 — 작은 그림 워커는 쓰고 나서 버린다) */
export const rawLoaded = (): boolean => !!modPromise

const describe = (err: unknown): string => {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (typeof err === 'number') return `LibRaw exception ${err}`
  const msg = (err as { message?: unknown } | null)?.message
  return typeof msg === 'string' ? msg : 'LibRaw exception'
}

const failure = (err: unknown): DecodeError => {
  if (err instanceof DecodeError) return err
  const text = describe(err)
  // C++ 예외는 글을 꺼낼 수 없다(모듈이 내보내지 않는다) — wasm 메모리가 한도 가까이 자랐으면 메모리 부족으로 본다
  const grown = !!memory && memory.buffer.byteLength > NEAR_LIMIT_BYTES
  if (grown || err instanceof RangeError || /memory|allocat|out of bounds|OOM/i.test(text)) {
    // 메모리 모자람 뒤에는 모듈을 다시 쓸 수 없다
    modPromise = null
    return new DecodeError('memory', text)
  }
  if (err instanceof WebAssembly.RuntimeError) {
    modPromise = null
    return new DecodeError('corrupt', text)
  }
  return new DecodeError('unsupported', text)
}

const corruptLine = (): string | undefined => stderr.find((l) => /data corrupted|unexpected end of file|Corrupt/i.test(l))

function metaFrom(m: RawMetadata): Partial<ImageMeta> {
  const out: Partial<ImageMeta> = {}
  const text = (s: unknown): string | undefined => (typeof s === 'string' && s.trim() ? s.trim() : undefined)
  const pos = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined)
  const make = text(m.camera_make)
  const model = text(m.camera_model)
  const lens = text(m.lens?.Lens)
  if (make) out.make = make
  if (model) out.model = model
  if (lens) out.lens = lens
  const iso = pos(m.iso_speed)
  const shutter = pos(m.shutter)
  const aperture = pos(m.aperture)
  const focal = pos(m.focal_len)
  if (iso) out.iso = Math.round(iso)
  if (shutter) out.shutter = shutter
  if (aperture) out.aperture = Math.round(aperture * 100) / 100
  if (focal) out.focalLength = Math.round(focal * 10) / 10
  const at = unixToLocalIso(m.timestamp ?? 0)
  if (at) out.takenAt = at
  return out
}

/** LibRaw flip(0 3 5 6) → EXIF 방향 */
export const flipToOrientation = (flip: number): number => (flip === 3 ? 3 : flip === 5 ? 8 : flip === 6 ? 6 : 1)

export interface RawPixels {
  /** 선형 sRGB RGB 16비트. 0점은 black(선형값 = (v − black) / (65535 − black)) */
  data: Uint16Array
  black: number
  /** 센서 단계에서 남긴 검정 받침(센서 단위). 0 = 못 썼다 */
  pedestal: number
  width: number
  height: number
  exposure: BaseExposure
  /** 센서 여유(EV) */
  headroomEV: number
  /** 센서 포화에 닿은 화소 비율 */
  clipped: number
  meta: Partial<ImageMeta>
  /** 반 크기로 풀었는가 */
  half: boolean
  /** 방향 잡은 원본 크기(줄이기 · 반 크기 전) */
  fullWidth: number
  fullHeight: number
}

export interface RawOptions {
  half: boolean
  maxEdge: number
}

export interface RawSession {
  /** 방향 잡은 원본 크기(줄이기 · 반 크기 전) */
  fullWidth: number
  fullHeight: number
  /** 화소를 푼다(몇 초 — 그동안 이 스레드는 멈춘다). preview = 내장 JPEG 의 밝기 표본(기본 밝기 맞춤) */
  develop(preview?: Percentiles): RawPixels
  dispose(): void
}

/**
 * RAW 를 연다(머리만 읽는다). bytes 는 여기서 wasm 안으로 복사되므로, 돌아온 뒤에는 놓아도 된다.
 * 못 열면 DecodeError('unsupported' | 'corrupt' | 'memory').
 */
export async function openRaw(bytes: Uint8Array, opts: RawOptions): Promise<RawSession> {
  const mod = await load().catch((err) => {
    throw new DecodeError('failed', `LibRaw load: ${describe(err)}`)
  })
  stderr.length = 0
  const raw = new mod.LibRaw()
  let alive = true
  const dispose = (): void => {
    if (!alive) return
    alive = false
    try {
      raw.delete()
    } catch {
      // 이미 놓았다
    }
  }
  try {
    let half = opts.half
    raw.open(bytes, settings(half))
    let before = raw.metadata(true)
    if (!before || !(before.width > 0) || !(before.height > 0)) throw new DecodeError('unsupported', 'LibRaw: no image')
    const fullWidth = before.width
    const fullHeight = before.height
    // 절반으로도 넉넉하면 반 크기로(디모자이크를 건너뛰어 몇 배 빠르다). 1억 화소급은 메모리 한도 때문에 반 크기로
    const tooBig = fullWidth * fullHeight * BYTES_PER_PIXEL + bytes.length > FULL_SIZE_BUDGET
    if (!half && (tooBig || (opts.maxEdge > 0 && Math.max(fullWidth, fullHeight) / 2 >= opts.maxEdge))) {
      half = true
      raw.open(bytes, settings(true))
      before = raw.metadata(true) ?? before
    }
    const dayMul = before.color_data?.pre_mul ?? []
    // 검정 받침: 검정을 덜 빼서 어두운 곳 노이즈가 0 에서 잘리지 않게 풀고, 남긴 만큼은 develop 이 뺀다
    const black0 = Number(before.color_data?.black) || 0
    let ped = pedestalFor(black0, before.color_data?.maximum)
    if (ped > 0) {
      raw.open(bytes, settings(half, black0 - ped))
      const again = raw.metadata(true)
      // 다시 열었는데 크기가 달라졌으면 받침 없이
      if (!again || again.width !== before.width || again.height !== before.height) {
        ped = 0
        raw.open(bytes, settings(half))
      }
    }
    const develop = (preview?: Percentiles): RawPixels => {
      try {
        const img = raw.imageData()
        const bad = corruptLine()
        if (bad) throw new DecodeError('corrupt', bad)
        if (!img || !(img.data instanceof Uint16Array) || img.bits !== 16 || img.data.length !== img.width * img.height * img.colors) {
          throw new DecodeError('unsupported', 'LibRaw: unexpected output')
        }
        const after = raw.metadata(true) ?? before!
        const color = after.color_data ?? {}
        // wasm 쪽 자료를 먼저 놓는다(다음 단계가 큰 배열을 쓴다)
        dispose()

        const preMul = color.pre_mul ?? [1, 1, 1]
        const pedestal = pedestalOut(ped, preMul, color.maximum)
        const dev = developCamera({ data: img.data, colors: img.colors, preMul, rgbCam: color.rgb_cam ?? [], pedestal, black: OUT_BLACK })
        suppressHotPixels(dev.data, img.width, img.height, dev.black)
        const baseline = color.dng_levels?.baseline_exposure
        const exposure = estimateBaseExposure({
          raw: lumaSamplesU16(dev.data, 3, dev.black),
          headroomEV: dev.headroomEV,
          preview,
          dngBaseline: typeof baseline === 'number' && baseline > -100 ? baseline : undefined,
        })
        let data = dev.data
        let width = img.width
        let height = img.height
        const fit = fitEdge(width, height, opts.maxEdge)
        if (fit.shrink) {
          data = shrinkArea(data, width, height, 3, fit.width, fit.height)
          width = fit.width
          height = fit.height
        }
        const meta = metaFrom(after)
        const kelvin = asShotKelvin({ camMul: color.cam_mul ?? [], dayMul, rgbCam: color.rgb_cam ?? [] })
        if (kelvin) meta.asShotKelvin = kelvin
        return { data, black: dev.black, pedestal: pedestal ? ped : 0, width, height, exposure, headroomEV: dev.headroomEV, clipped: dev.clipped, meta, half, fullWidth, fullHeight }
      } catch (err) {
        dispose()
        throw failure(err)
      }
    }
    return { fullWidth, fullHeight, develop, dispose }
  } catch (err) {
    dispose()
    throw failure(err)
  }
}

export interface RawThumbnail {
  /** JPEG 바이트 또는 RGB 8비트 */
  data: Uint8Array
  format: 'jpeg' | 'rgb'
  width: number
  height: number
  /** 원본의 EXIF 방향 — 썸네일에 방향 정보가 없을 때 쓴다 */
  orientation: number
  meta: Partial<ImageMeta>
  /** 방향 잡은 원본 크기 */
  rawWidth: number
  rawHeight: number
}

/** LibRaw 가 아는 내장 썸네일(구조를 직접 못 읽은 형식용). 없으면 undefined */
export async function rawThumbnail(bytes: Uint8Array): Promise<RawThumbnail | undefined> {
  let mod: LibRawModule
  try {
    mod = await load()
  } catch {
    return undefined
  }
  stderr.length = 0
  const raw = new mod.LibRaw()
  try {
    raw.open(bytes, settings(true))
    const m = raw.metadata(false)
    const t = raw.thumbnailData()
    if (!m || !t || !t.data || t.data.length < 64) return undefined
    const format = t.format === 'jpeg' ? 'jpeg' : t.format === 'bitmap' && t.data.length === t.width * t.height * 3 ? 'rgb' : undefined
    if (!format) return undefined
    return { data: t.data, format, width: t.width, height: t.height, orientation: flipToOrientation(m.flip), meta: metaFrom(m), rawWidth: m.width, rawHeight: m.height }
  } catch (err) {
    // 치명적인 실패면 모듈을 버린다
    failure(err)
    return undefined
  } finally {
    try {
      raw.delete()
    } catch {
      // 이미 놓았다
    }
  }
}
