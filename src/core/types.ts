// 현상실 공통 규격 — 모듈(engine · decode · auto · looks · state · ui)이 이 파일로만 맞물린다.
// 이 파일의 모양을 바꾸면 모든 모듈을 같이 고친다.

// ───────── 편집값(비파괴, JSON 저장 가능) ─────────

/** 곡선 점: [입력 0..1, 출력 0..1], x 오름차순. 기본 [[0,0],[1,1]] */
export type CurvePoint = [number, number]

export interface CurveSet {
  rgb: CurvePoint[]
  r: CurvePoint[]
  g: CurvePoint[]
  b: CurvePoint[]
}

/** 색상 8칸 순서(고정): 빨강 주황 노랑 초록 청록 파랑 보라 자홍 */
export const HUE_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const
export type HueBand = (typeof HUE_BANDS)[number]
/** 각 칸 중심 색상(도) */
export const HUE_CENTERS = [0, 30, 60, 120, 180, 240, 280, 320] as const

/** 색 보정 바퀴 한 개: h 0..360, s 0..100, l -100..100 */
export interface GradeWheel {
  h: number
  s: number
  l: number
}

export type MaskType = 'linear' | 'radial'

/** 부분 보정값 — 전체 보정값에 가중치만큼 더한다 */
export interface MaskAdjust {
  exposure: number // EV -4..4
  contrast: number // -100..100
  highlights: number
  shadows: number
  temp: number
  tint: number
  saturation: number
  clarity: number
}

/**
 * 부분 보정. 좌표는 「방향 잡은 그림」(rotate90 · flip 뒤, 자르기 · 기울임 앞) 기준 0..1.
 * linear: (x0,y0) 에서 100%, (x1,y1) 에서 0% 로 줄어든다.
 * radial: 중심 (x0,y0), 반지름 rx · ry(각각 그림 너비 · 높이 비율), 기울기 angle(도). feather 0..100.
 */
export interface LocalMask {
  id: string
  type: MaskType
  on: boolean
  invert: boolean
  x0: number
  y0: number
  x1: number
  y1: number
  rx: number
  ry: number
  angle: number
  feather: number
  adj: MaskAdjust
}

export const MAX_MASKS = 4

/** 가리기 방식: fill 메우기(모델 없음) · model 모델로 메우기 · blur 흐림 · mosaic 모자이크 · solid 단색 */
export const REDACT_MODES = ['fill', 'model', 'blur', 'mosaic', 'solid'] as const
export type RedactMode = (typeof REDACT_MODES)[number]
export const REDACT_COLORS = ['black', 'white', 'around'] as const
/** 단색: 검정 · 흰색 · 주변 색 */
export type RedactColor = (typeof REDACT_COLORS)[number]

/**
 * 가릴 곳. 좌표는 「방향 잡은 그림」(rotate90 · flip 뒤, 자르기 · 기울임 앞) 기준 0..1 네모.
 * 원본 화소를 실제로 바꿔 그린다(보정 · 자르기보다 앞). 원본 파일은 그대로
 */
export interface RedactItem {
  id: string
  on: boolean
  mode: RedactMode
  x: number
  y: number
  w: number
  h: number
  /** 흐림 · 모자이크의 세기 0..100, 기본 50 */
  strength: number
  color: RedactColor
}

export const MAX_REDACT = 24

/**
 * 자르기 틀. 「결과 평면」(방향 잡은 그림에 원근 → 기울임을 건 뒤의 평면) 안의 축 정렬 사각형.
 * 원근이 0 이면 「기울인 좌표계」(그림을 그림 중심에서 -straighten 도 돌린 좌표계)와 같다.
 * x · w 는 그림 너비 W, y · h 는 높이 H 로 나눈 값. 그림 한가운데는 늘 (0.5, 0.5). 기울임 · 원근이 0 이면 흔한 0..1 자르기 사각형과 같다.
 * 자르기 화면에서는 그림 밖(0..1 밖)까지 가도 된다 — 밖은 투명.
 */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface Geometry {
  rotate90: 0 | 1 | 2 | 3 // 시계 방향 90도 횟수
  flipH: boolean
  flipV: boolean
  straighten: number // 도, -45..45 (양수 = 그림이 시계 방향으로 돈다)
  /** 수직 원근, 도. -30..30. 양수 = 위가 벌어진 건물(내려다본 사진)을 편다 · 음수 = 위가 좁아진 건물(올려다본 사진)을 편다 */
  vertical: number
  /** 수평 원근, 도. -30..30. 양수 = 오른쪽이 벌어진 그림을 편다(오른쪽이 좁아진다) */
  horizontal: number
  crop: CropRect
  /** 비율 고정 "원본" | "1:1" | "4:5" | "3:2" | "16:9" … | null(자유) */
  aspect: string | null
}

export type BaseTone = 'auto' | 'none' | 'standard'

export interface EditParams {
  v: 1
  /** 기본 톤: auto = RAW(선형) 는 standard, 그 밖은 none */
  profile: { base: BaseTone }
  /** 화이트밸런스 상대값 -100..100. RAW 는 촬영값 기준, 그 밖은 그림 그대로 기준 */
  wb: { temp: number; tint: number }
  light: {
    exposure: number // EV -5..5
    contrast: number // 이하 -100..100
    highlights: number
    shadows: number
    whites: number
    blacks: number
  }
  presence: {
    texture: number // -100..100
    clarity: number
    dehaze: number
    vibrance: number
    saturation: number
  }
  curve: CurveSet
  hsl: { hue: number[]; sat: number[]; lum: number[] } // 각 8칸, -100..100
  grading: {
    shadows: GradeWheel
    midtones: GradeWheel
    highlights: GradeWheel
    global: GradeWheel
    blending: number // 0..100, 기본 50
    balance: number // -100..100
  }
  mono: { on: boolean; mix: number[] } // 흑백 + 색상별 밝기 8칸 -100..100
  detail: {
    sharpen: number // 0..150
    sharpenRadius: number // 0.5..3 (원본 화소)
    sharpenMasking: number // 0..100 (가장자리만)
    noise: number // 0..100 밝기 노이즈
    colorNoise: number // 0..100 색 노이즈
  }
  effects: {
    grain: number // 0..100
    grainSize: number // 0..100, 기본 25
    grainRough: number // 0..100, 기본 50
    grainColor: boolean // 색 알갱이. 기본 false(흑백 알갱이)
    vignette: number // -100(어둡게)..100(밝게)
    vignetteMid: number // 0..100, 기본 50
    vignetteRound: number // -100..100, 기본 0
    vignetteFeather: number // 0..100, 기본 50
    fade: number // 0..100 검정 띄우기
    glow: number // 0..100 밝은 곳 번짐
    halation: number // 0..100 밝은 곳 붉은 번짐(필름)
  }
  geometry: Geometry
  masks: LocalMask[]
  /** 가리기. 옛 저장본에는 없다(빈 목록으로 읽는다) */
  redact: RedactItem[]
  /** 필터. strength 0..150, 기본 100 */
  look: { id: string | null; strength: number }
  /** 불러온 3D LUT(.cube). strength 0..100 */
  lut: { id: string | null; strength: number }
}

export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

/** 필터 · 자동조정이 건드릴 수 있는 부분(기하 · 부분 보정 · look · lut 제외) */
export type TonePart = Pick<EditParams, 'wb' | 'light' | 'presence' | 'curve' | 'hsl' | 'grading' | 'mono' | 'detail' | 'effects'>
export type TonePatch = DeepPartial<TonePart>

/**
 * 엔진이 받는 값 = 편집값에 필터를 섞은 결과(`looks/resolve.ts` 의 resolveParams).
 * - curves: 차례로 적용할 곡선들(사용자 곡선, 필터 곡선). 엔진이 LUT 하나로 합친다.
 * - monoAmount: 0(컬러)..1(흑백). 흑백 필터를 strength 로 줄이면 중간값.
 * - base: 'auto' 가 풀린 값.
 */
export interface ResolvedParams extends Omit<EditParams, 'look' | 'curve' | 'profile' | 'redact'> {
  base: 'none' | 'standard'
  curves: CurveSet[]
  monoAmount: number
  lutStrength: number // 0..1
}

// ───────── 필터 ─────────

export type LookGroup = 'basic' | 'film' | 'cinema' | 'vintage' | 'mood' | 'portrait' | 'landscape' | 'food' | 'mono'

export interface LocalText {
  ko: string
  en: string
}

export interface Look {
  id: string
  group: LookGroup
  name: LocalText
  desc?: LocalText
  /** strength 100 일 때 편집값에 더할 값. curve 는 합성, mono.on 은 monoAmount 로 */
  patch: TonePatch
}

/** 3D LUT: size^3 칸, data 는 r 이 가장 빨리 도는 순서의 RGB(0..1) */
export interface Lut3D {
  id: string
  name: string
  size: number
  data: Float32Array
}

// ───────── 불러온 그림 ─────────

export interface ImageMeta {
  fileName: string
  fileSize: number
  format: string // 'JPEG' 'NEF' 'HEIC' …
  make?: string
  model?: string
  lens?: string
  iso?: number
  shutter?: number // 초
  aperture?: number // f 값
  focalLength?: number // mm
  takenAt?: string // ISO 8601
  /** 원본 화소 크기(방향 반영 뒤) */
  width: number
  height: number
  /** RAW 촬영 색온도(K) 추정 — 알 수 있을 때만 */
  asShotKelvin?: number
  bitDepth: 8 | 16
}

export type PixelSource =
  /** 브라우저가 푼 sRGB 8비트 */
  | { type: 'bitmap'; bitmap: ImageBitmap }
  /** sRGB 감마 RGBA 8비트 */
  | { type: 'u8'; data: Uint8Array | Uint8ClampedArray }
  /**
   * 16비트 RGB(3) 또는 RGBA(4). linear=true 면 선형 sRGB 원색, false 면 sRGB 감마.
   * black = 0 에 해당하는 저장 값(선형일 때만, 없으면 0): 선형값 = (v − black) / (65535 − black).
   * 어두운 곳 노이즈의 음수를 버리지 않고 담는 받침 — 평균한 뒤에만 0 에서 자른다
   */
  | { type: 'u16'; data: Uint16Array; channels: 3 | 4; linear: boolean; black?: number }

export interface DecodedImage {
  kind: 'raw' | 'heif' | 'bitmap'
  width: number
  height: number
  pixels: PixelSource
  /**
   * 선형 원본에만 뜻이 있다. 엔진이 가장 먼저 2^baseExposure 를 곱한다.
   * RAW 는 하이라이트 여유를 남기려 어둡게 풀고 이 값으로 되돌린다.
   */
  baseExposure: number
  /** baseExposure 를 곱한 뒤 원본이 담을 수 있는 가장 밝은 값(선형). sRGB 원본은 1 */
  whiteLevel: number
  meta: ImageMeta
  /** RAW 를 못 풀어 내장 JPEG 로 대신 열었을 때 true */
  previewOnly?: boolean
  /** EXIF 원본 바이트(JPEG APP1 본문) — 내보낼 때 다시 넣는다. 없으면 생략 */
  exif?: Uint8Array
}

export interface DecodeProgress {
  stage: 'read' | 'preview' | 'decode' | 'done'
  /** 0..1, 모르면 생략 */
  ratio?: number
}

export interface DecodeOptions {
  /** 긴 변이 이보다 크면 줄인다(기기 메모리 보호). 0 = 그대로 */
  maxEdge?: number
  /** RAW 를 반 크기로 빠르게(미리보기용) */
  half?: boolean
  onProgress?: (p: DecodeProgress) => void
  /** RAW 내장 JPEG 을 먼저 넘겨준다(전체 디코드 전 빠른 화면) */
  onPreview?: (img: DecodedImage) => void
  signal?: AbortSignal
}

/** decode/index.ts 가 내보내는 것 */
export interface Decoder {
  /** 열 수 있는 확장자(소문자, 점 없음) */
  readonly extensions: readonly string[]
  /** <input accept> 값 */
  readonly accept: string
  isSupported(file: File): boolean
  decode(file: File, opts?: DecodeOptions): Promise<DecodedImage>
  /** 필름스트립용 작은 그림(긴 변 size). RAW 는 내장 JPEG 사용 */
  thumbnail(file: File, size: number): Promise<ImageBitmap>
}

// ───────── 엔진 ─────────

/** 분석용 작은 그림: 선형 sRGB RGB, 길이 width*height*3. 원본(보정 · 기하 전), baseExposure 반영 */
export interface AnalysisImage {
  width: number
  height: number
  data: Float32Array
}

export interface Histogram {
  r: Uint32Array // 각 256칸
  g: Uint32Array
  b: Uint32Array
  l: Uint32Array
  total: number
  /** 0 과 255 에 몰린 비율(0..1) */
  clipLow: number
  clipHigh: number
}

/**
 * 화면 그리기 틀. 캔버스 = 보이는 창 크기(× 화소 비율)이고, 결과 그림의 보이는 부분만 그린다.
 * scale = 결과 그림 1화소가 차지하는 캔버스 화소 수(1 = 100%).
 * cx · cy = 캔버스 한가운데에 오는 결과 그림 좌표(0..1).
 */
export interface ViewTransform {
  width: number // 캔버스 화소
  height: number
  scale: number
  cx: number
  cy: number
}

export interface ViewFlags {
  /** 보정 전 보기(기하는 유지) */
  before: boolean
  /** 넘친 밝은 곳 빨강 · 뭉친 어두운 곳 파랑 */
  clipWarn: boolean
  /** 이 id 의 부분 보정 범위를 붉게 겹쳐 보여 준다 */
  maskOverlay: string | null
  /** 0..1 이면 그 가로 위치 왼쪽은 보정 전, 오른쪽은 보정 후 */
  split: number | null
}

export interface ExportRenderOptions {
  /** 결과 긴 변 화소. 생략 = 원본 크기 */
  maxEdge?: number
  onProgress?: (ratio: number) => void
  signal?: AbortSignal
}

/**
 * 원본 텍스처에 덮을 네모(원본 화소 좌표, 방향 잡기 전).
 * data = RGBA. 8비트(sRGB) 원본은 Uint8, 16비트 원본은 선형 Float32(baseExposure 를 곱하기 전)
 */
export interface SourcePatch {
  x: number
  y: number
  width: number
  height: number
  data: Uint8Array | Uint8ClampedArray | Float32Array
}

/** engine/index.ts 의 createRenderer(canvas) 가 돌려주는 것 */
export interface Renderer {
  readonly canvas: HTMLCanvasElement
  readonly caps: { maxTextureSize: number; floatTargets: boolean; webgl2: boolean }
  /** 원본을 올리고 흐린 길잡이 판을 만든다. 앞 그림은 버린다 */
  setImage(img: DecodedImage): void
  hasImage(): boolean
  /** 올린 원본 크기(방향 잡기 전) */
  sourceSize(): { width: number; height: number }
  setParams(p: ResolvedParams): void
  setLut(lut: Lut3D | null): void
  setFlags(f: Partial<ViewFlags>): void
  setView(v: ViewTransform): void
  /** 다음 프레임에 한 번 그린다(여러 번 불러도 한 번) */
  requestRender(): void
  /** 그린 뒤 부른다 */
  onRendered(cb: (() => void) | null): void
  /** 지금 params 의 기하로 본 결과 그림 크기(원본 해상도) */
  outputSize(): { width: number; height: number }
  /** 원본 분석용 작은 그림(긴 변 maxEdge, 기본 256) */
  readAnalysis(maxEdge?: number): AnalysisImage
  /** 지금 결과의 히스토그램 */
  readHistogram(): Histogram
  /** 주어진 값으로 작은 그림을 그려 돌려준다(필터 · 자동 미리보기). 긴 변 maxEdge */
  renderThumb(p: ResolvedParams, maxEdge: number): ImageData
  /** 전체 해상도로 그려 캔버스에 담아 준다(타일로 나눠 그림) */
  renderFull(p: ResolvedParams, opts?: ExportRenderOptions): Promise<HTMLCanvasElement | OffscreenCanvas>
  /** 방향 잡은 그림 좌표(0..1)의 원본 색(선형 sRGB, 5×5 평균) — 화이트밸런스 스포이드 */
  sampleSource(u: number, v: number): [number, number, number]
  /**
   * 끄는 중(슬라이더 · 곡선 점을 움직이는 동안)임을 알린다. 최근 프레임이 느린 기기에서만 그동안 낮은 해상도로 그리고,
   * false 가 오면(또는 잠깐 멈추면) 제 해상도로 다시 그린다. 없는 렌더러도 있다(선택)
   */
  setInteractive?(on: boolean): void
  /**
   * 원본 화소의 네모들을 바꾼다(가리기). restore 를 먼저 올리고 apply 를 올린다.
   * apply 는 기억해 두고 원본을 다시 올릴 때(온 크기 도착 · 컨텍스트 복구) 다시 덮는다. setImage 는 기억을 비운다.
   * 없는 렌더러도 있다(선택)
   */
  patchSource?(apply: SourcePatch[], restore?: SourcePatch[]): void
  /** 온 크기 원본이 다 올라오면 풀린다(선택) */
  whenReady?(): Promise<void>
  dispose(): void
}

// ───────── 자동조정 ─────────

export interface AutoConcept {
  id: string
  name: LocalText
  desc: LocalText
}

/** auto/index.ts 의 analyze() 결과 — 화면은 속을 보지 않는다 */
export interface ImageStats {
  [key: string]: unknown
}

export interface AutoOptions {
  /** 0..150, 기본 100 */
  strength?: number
  meta?: ImageMeta
  /** 원본이 선형(RAW)인지 */
  linearSource?: boolean
}
