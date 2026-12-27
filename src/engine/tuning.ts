// 엔진 세기 · 범위 상수 한 곳. 슬라이더 끝값(±100)이 「세지만 쓸 수 있는」 정도가 되게 맞춘 값.

// ───────── 길잡이 판 ─────────
/** 길잡이 판 긴 변(화소) */
export const GUIDE_EDGE = 384
/** 잔결 판 = 원본의 1/N */
export const GUIDE_A_DIV = 4
export const GUIDE_A_MAX = 2048
/** 잔결 판 흐림(판 화소) */
export const GUIDE_A_SIGMA = 1.5
/** 넓은 판(하이라이트 · 섀도) 반경 — 긴 변 비율 */
export const WIDE_RADIUS = 0.04
/** 넓은 판이 경계로 보는 로그 밝기 분산(스톱²) */
export const WIDE_EDGE_VAR = 0.2
/** 명료도 판 반경 — 긴 변 비율 */
export const CLARITY_RADIUS = 0.024
export const CLARITY_EDGE_VAR = 0.9
/** 어두운 채널 묶음 반경 — 긴 변 비율 */
export const DARK_RADIUS = 0
/** 안개 판을 고르는 창 — 긴 변 비율 */
export const DARK_SMOOTH = 0.03
export const DARK_EPS = 0.0015
/** 대기광을 고를 때 쓰는 묶음 반경 — 긴 변 비율 */
export const AIR_RADIUS = 0.016
/** 대기광을 고르는 어두운 채널 윗부분 비율 */
export const AIR_TOP = 0.002
export const AIR_MIN = 0.12
/** 로그 밝기 바닥 */
export const LOG_EPS = 1 / 4096

// ───────── 원본 올리기 ─────────
/** 긴 변이 이보다 큰 16비트 원본은 줄인 대신 판을 먼저 올리고 온 크기는 뒤에서 나눠 올린다 */
export const PROXY_EDGE = 2048
/** 뒤에서 올릴 때 한 번에 쓰는 시간(ms) — 화면이 끊기지 않게 */
export const UPLOAD_SLICE_MS = 6
/** GPU 가 앞 토막을 끝냈는지 다시 물어보는 틈(ms) */
export const UPLOAD_POLL_MS = 4
/**
 * GPU 가 오래 붙잡히는 일(큰 텍스처 첫 채우기 · 밉 만들기)은 화면 스레드가 결과를 읽어 간 지 이만큼(ms) 지난 뒤에 맡긴다.
 * 읽기(히스토그램 · 작은 그림)는 GPU 가 하던 일을 다 끝낼 때까지 화면 스레드를 세우므로, 열자마자 몰리는 읽기와 겹치지 않게 한다
 */
export const UPLOAD_QUIET_MS = 350
/** 읽기가 끊이지 않아도 setImage 뒤 이만큼(ms) 지나면 더 미루지 않는다 */
export const UPLOAD_MAX_WAIT_MS = 3000

// ───────── 끄는 동안 가볍게 ─────────
/** 제 해상도 한 프레임이 이보다 오래 걸리면(ms) 끄는 동안 반으로 줄여 그린다 */
export const INTERACTIVE_SLOW_MS = 40
/** 이보다 오래 걸리면 1/3 로 */
export const INTERACTIVE_VERY_SLOW_MS = 130
/** 끄는 중에도 이만큼(ms) 새 프레임이 없으면 제 해상도로 다시 그린다 */
export const INTERACTIVE_SETTLE_MS = 180
/** 프레임 시간은 최근 이만큼의 가운데 값으로(셰이더를 처음 만드는 프레임 같은 튀는 값을 거른다) */
export const FRAME_TIME_SAMPLES = 5

// ───────── 원본 읽기 ─────────
/** 축소 화면 밉 단계 치우침(음수 = 또렷하게) */
export const LOD_BIAS = -0.35
/** 세부(선명 · 노이즈)를 계산하는 가장 작은 확대율 */
export const DETAIL_MIN_SCALE = 0.3

// ───────── 기본 톤 ─────────
// core/color.ts baseRaw 의 수 그대로
export { BASE_C, BASE_M } from '../core/color'
/** sRGB 원본의 화면 값 ↔ 장면 값(하이라이트 · 섀도용) 곡선 — 기본 톤과 같은 꼴, 수는 따로 */
export const SCENE_C = 1.3
export const SCENE_M = 0.578
/** 톤 기준 밝기: luma 와 가장 큰 채널을 섞는 비율 */
export const NORM_MAX_MIX = 0.5
/** 'none' 눌러 담기 무릎(선형) */
export const CLIP_KNEE = 0.6
/** sRGB 원본을 장면 값으로 볼 때 가정하는 흰색 */
export const NONE_WHITE = 4
/** RAW 표준 톤: 흰색 근처 무채색 섞기 */
export const WHITE_DESAT_START = 0.88
export const WHITE_DESAT = 0.85

// ───────── 하이라이트 · 섀도(장면 스톱) ─────────
/** 중간 회색 위 몇 스톱부터 하이라이트로 보나 */
export const HL_START = 0.3
export const HL_SOFT = 1.2
/** 스톱당 눌러 주는 양(−100 일 때, 1 보다 작아야 순서가 안 뒤집힌다) */
export const HL_DOWN = 0.62
export const HL_UP = 0.42
/** 흰색 수준의 이 비율부터 덜 누른다 · 흰색에서 남기는 비율 */
export const HL_TOP_START = 0.4
export const HL_TOP_KEEP = 0.5
/** 중간 회색 아래 몇 스톱부터 섀도로 보나 */
export const SH_START = -0.2
export const SH_SOFT = 2.1
/** 가장 어두운 곳을 여는 양(스톱) */
export const SH_UP = 2.5
export const SH_DOWN = 1.7

// ───────── 디헤이즈 ─────────
export const DEHAZE_OMEGA = 0.9
/** 대기광에 가까운 곳에서 줄이는 비율 */
export const DEHAZE_SKY = 0.42
export const DEHAZE_T_MIN = 0.3
/** 걷어낸 만큼 어두워지는 것을 되돌리는 양(스톱) */
export const DEHAZE_LIFT = 0.35
export const HAZE_ADD = 0.62

// ───────── 명료도 · 잔결 ─────────
export const CLARITY_UP = 0.95
export const CLARITY_DOWN = 0.8
export const CLARITY_LIMIT = 1.4
export const TEXTURE_UP = 1.5
export const TEXTURE_DOWN = 1.0
export const TEXTURE_LIMIT = 0.32
/** 잔결: 이웃 판과 이만큼(스톱) 다르면 센 경계로 보고 줄인다 */
export const TEXTURE_EDGE = 0.5

// ───────── 화면 톤 ─────────
/** 중간 회색(선형 0.18)의 sRGB 값 */
export const PIVOT = 0.4614
/** 대비 ±100 = 중간 기울기 2^±이 값 */
export const CONTRAST_STOPS = 0.8
/** 채널별 곡선과 밝기 비율 곡선을 섞는 비율 */
export const CONTRAST_CHANNEL_MIX = 0.55
export const WHITES_RANGE = 0.22
export const WHITES_DOWN = 0.15
export const BLACKS_RANGE = 0.16
export const CURVE_SIZE = 1024

// ───────── 색 ─────────
export const HUE_LUT_SIZE = 256
/** 색상 ±100 = 이 각도(도) */
export const HSL_HUE_DEG = 30
/** 색상별 밝기 ±100 = 이 스톱 */
export const HSL_LUM_EV = 1.1
/** 무채색 보호: 이 채도(Oklab)부터 온전히 적용 */
export const CHROMA_FULL = 0.045
/** 밝기를 바꾸는 조정(색상별 밝기 · 흑백 믹서)은 더 넓게 — 색 노이즈가 얼룩으로 번지지 않게 */
export const CHROMA_FULL_LUM = 0.12
export const VIB_GAIN = 1.0
/** 이 채도(Oklab) 이상은 생동감이 더하지 않는다 */
export const VIB_CMAX = 0.21
export const VIB_NEG_LOW = 0.85
export const VIB_NEG_HIGH = 0.55
/** 피부색 중심(HSV 색상, 0..1) · 너비 · 보호 비율 */
export const SKIN_HUE = 0.068
export const SKIN_WIDTH = 0.055
export const SKIN_PROTECT = 0.65
export const SAT_GAIN = 1.0
/** 흑백 믹서 ±100 = 이 스톱 */
export const MONO_EV = 1.3
/** 색 보정 바퀴 s=100 일 때 Oklab 채도 */
export const GRADE_CHROMA = 0.11
export const GRADE_LUM = 0.2
export const GRADE_BALANCE = 1.2
export const FADE_LIFT = 0.17

// ───────── 효과 ─────────
/** 비네팅 −100 = 구석 이 스톱만큼 어둡게 */
export const VIGNETTE_EV = 2.6
export const VIGNETTE_UP = 2.2
/** 번짐 판 긴 변 */
export const BLOOM_EDGE = 192
/** 번짐 반경 — 긴 변 비율(글로우, 할레이션) */
export const GLOW_SIGMA = 0.034
export const HALATION_SIGMA = 0.011
export const GLOW_LO = 0.32
export const GLOW_HI = 1.0
export const HALATION_LO = 0.6
export const HALATION_HI = 0.98
export const GLOW_GAIN = 1.7
export const HALATION_GAIN = 1.1
/** 그레인: 긴 변에 놓이는 알갱이 수(크기 0 · 100) */
export const GRAIN_CELLS_FINE = 3400
export const GRAIN_CELLS_COARSE = 560
/** 그레인 100 · 중간톤 · 100% 보기일 때 감마 값 표준편차 근처 */
export const GRAIN_AMOUNT = 0.3
/** 색 알갱이: 채널마다 따로 노는 몫 · 그만큼 준 밝기 알갱이를 메우는 배율 */
export const GRAIN_COLOR_MIX = 0.75
export const GRAIN_COLOR_GAIN = 1.25
/** 디더 폭(8비트 한 칸 기준) */
export const DITHER = 0.98

// ───────── 세부 ─────────
export const SHARPEN_GAIN = 1.6
export const SHARPEN_MASK = 0.05
/** 선명화가 이웃 범위를 넘어도 되는 몫(테 막기) */
export const SHARPEN_OVER = 0.35
/** 아래쪽 넘침을 여는 밝기(제곱근 영역): 이 사이에서 0 → SHARPEN_OVER */
export const SHARPEN_UNDER_AT = [0.1, 0.35] as const
/** 밝기 노이즈로 보는 밝기 차이(제곱근 영역, 세기 100 일 때) */
export const NOISE_SIGMA = 0.085
/** 1단계 이웃 거리(대각선 방향 화소): 이 값에서 세기 100 일 때 NOISE_SPREAD 만큼 더 */
export const NOISE_NEAR = 1
export const NOISE_SPREAD = 0.25
/** 어두운 곳에서 문턱을 넓히는 몫 · 그 밝기(제곱근 영역) */
export const NOISE_DARK = 0.8
export const NOISE_DARK_AT = [0.12, 0.45] as const
/** 2단계: 읽는 밉 단계(화면 밉에 더한다 — 2 = 4×4 화소 평균) · 고리 반경(화소) · 문턱(1단계 대비) */
export const NOISE_LOD2 = 2
export const NOISE_RADIUS2 = 3.2
export const NOISE_SIGMA2 = 0.9
/** 2단계: 가운데의 거친 값과 견주는 문턱(1단계 대비) — 좁을수록 대비 낮은 경계를 지킨다 */
export const NOISE_SIGMA2_COARSE = 0.4
/** 2단계에서 1단계 결과가 갖는 몫(먼 이웃 여덟 칸이 각 1) */
export const NOISE_NEAR_WEIGHT = 2
/** 닮은 이웃의 몫 합(최대 12)이 이 사이보다 작으면 외톨이 점으로 본다 */
export const NOISE_LONE = [0.3, 1.2] as const
/**
 * 제곱근 영역의 바닥(화면 선형값): sqrt(|x| + 바닥) − sqrt(바닥), 부호 유지. 바닥 아래는 선형에 가깝다 —
 * 0 을 넘나드는 어두운 곳 노이즈(읽기 노이즈)가 벌어지지 않아 검은 점으로 남지 않는다.
 * 바닥 = NOISE_FLOOR × 세기²(고감도일수록 읽기 노이즈가 지배하는 밝기가 올라간다) + NOISE_FLOOR_MIN
 */
export const NOISE_FLOOR = 0.09
export const NOISE_FLOOR_MIN = 1e-5
/** 색이 닮은 이웃의 몫 합(최대 8.8)이 이 사이 × 색 세기보다 작으면 색 외톨이로 본다(거친 값의 색을 쓴다 — 두세 화소로 뭉친 색 점까지) */
export const COLOR_LONE = [1, 3] as const
/** 가운데 밝기가 음수(있을 수 없는 값)면 이 폭에 걸쳐 가까운 이웃 평균으로 넘긴다(바닥 영역 값) */
export const NOISE_NEG = 0.01
/** 색 노이즈가 먼 이웃을 쓰는 몫 */
export const COLOR_NOISE_FAR = 0.6
export const COLOR_NOISE_SIGMA = 0.16
/** 색 노이즈로 보는 색 차이(제곱근 영역) */
export const COLOR_EDGE_SIGMA = 0.05
/** 넓은 색 얼룩으로 보는 색 차이(이보다 크면 색 경계) */
export const COLOR_BLOTCH_SIGMA = 0.035
/** 색 노이즈 100 에서 그 문턱에 더하는 폭 */
export const COLOR_BLOTCH_GROW = 0.2
/** 잔결 판 안에서 색 경계로 보는 색 차이(둘레 판 색과의 차이) */
export const COLOR_BLOTCH_EDGE = 0.03
/** 그 둘레를 보는 거리(잔결 판 화소) */
export const COLOR_BLOTCH_REACH = 1.5
/** 밝기가 다른 곳(경계)의 판 색은 덜 쓴다 — 클수록 엄하게 */
export const COLOR_BLOTCH_LUMA = 1
/** 잔결 판 색으로 바꾸는 몫(세기 1 기준, 1 에서 멈춘다) */
export const COLOR_BLOTCH_MIX = 2
/** 색 노이즈 슬라이더 응답 — 낮은 값에서 먼저 듣게(1 = 직선) */
export const COLOR_NOISE_CURVE = 3

// ───────── 스포이드 ─────────
/** 긴 변이 이만큼인 밉 단계에서 5×5 를 읽는다(그보다 작은 그림은 원본 화소) */
export const PICK_EDGE = 640

// ───────── 내보내기 ─────────
export const TILE = 2048
/** 타일 하나에 쓰는 시간 목표(ms). 넘으면 다음 줄부터 반으로 — 느린 기기에서 화면이 멈추지 않게 */
export const TILE_BUDGET_MS = 250
/** 목표의 이 몫보다 빠르면 다음 줄부터 두 배로(넓이 4배가 되어도 목표의 절반 — 오락가락하지 않게) */
export const TILE_GROW_SHARE = 1 / 8
/** 처음 줄의 타일 한 변 · 가장 작은 한 변 */
export const TILE_START = 512
export const TILE_MIN = 256
export const HISTOGRAM_EDGE = 256
