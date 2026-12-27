// 자동조정 숫자 기준 한 곳. 밝기 값은 「표시 밝기」(기본 톤 뒤 sRGB 인코딩 0..1).

/** 분석 */
export const ANALYZE = {
  LINEAR_DETECT: 1.02, // 이보다 큰 값이 있으면 선형(RAW) 원본
  WHITE_MAX: 16,
  VALUE_MAX: 64,
  HIST_BINS: 1024,
  CLIP_HIGH: 0.99, // 표시값 넘침
  CLIP_LOW: 0.012, // 표시값 뭉침
  SRC_CLIP: 0.97, // 원본 한계 비율(복구 못 함)
  BRIGHT_LEVEL: 0.86,
  DARK_LEVEL: 0.2,
  DIM_LEVEL: 0.3, // 역광 판정용 어두운 곳
  SAMPLE_MAX: 1200, // 예측 모델 표본 수
  CENTER_SIGMA: 0.28, // 가운데 가중(짧은 변 비율)
  AIR_GRAY_MIX: 0.35, // 대기광을 회색 쪽으로(엔진과 같은 값)
  SAT_FLOOR: [0.04, 0.2], // 이보다 어두운 화소의 채도는 덜 센다
  SAT_TOP_MIN: 0.2, // 채도 분위수를 재는 밝기 하한
  SAT_TOP_Q: 0.9,
  COLORFUL_MEAN: 0.3, // 색 풍부함 식의 평균 몫
  NOISE_BAND: [0.1, 0.9], // 노이즈를 재는 밝기 범위
  NOISE_Q: 0.3, // 평평한 곳 = 잔차가 작은 쪽 분위수
  NOISE_SPAN: 0.1, // 잔차 히스토그램 범위
} as const

/** 화이트밸런스 추정 — 색 좌표는 (ln R/G, ln B/G) */
export const WB = {
  CAND_LO: 0.08, // 후보 화소 밝기 범위
  CAND_HI: 0.96,
  CHROMA_RANGE: 1.0, // 색 좌표 히스토그램 범위(±)
  CHROMA_BINS: 50,
  PRIOR_RADIUS: 0.5, // 작은 색 치우침을 더 믿는다
  CLUSTER_RADIUS: 0.09, // 무채색 무리 반지름
  MEAN_SHIFT_STEPS: 3,
  MASS_LO: 0.02, // 무리 크기 → 신뢰도
  MASS_HI: 0.12,
  SPREAD_LO: 0.05, // 무리의 밝기 퍼짐 → 신뢰도(한 물체면 낮다)
  SPREAD_HI: 0.16,
  SPREAD_FLOOR: 0.25,
  AGREE_FLOOR: 0.7, // 회색 세계 · 회색 가장자리와 어긋날 때 남기는 몫
  ORIGIN_PENALTY: 0.85, // 이미 무채색이 있으면 덜 믿는다
  NO_CLUSTER: 0.3, // 무채색 무리를 못 찾았을 때의 신뢰도 몫
  MAX_CAST_SOFT: 0.8, // MAX_CAST 의 이 비율부터 신뢰도를 낮춘다
  BRIGHT_CAST_SOFT: 0.6,
  MIN_CAND: 16, // 후보 화소가 이보다 적으면 추정하지 않는다
  DEADBAND: 0.035, // 이보다 작은 치우침은 그대로
  MAX_CAST: 0.9, // 이보다 크면 색 치우침이 아니라 장면 색
  WARM_KEEP: 0.65, // 따뜻한 치우침(노을 · 조명)은 이만큼만 고친다
  WARM_KEEP_NIGHT: 0.35,
  CORRECT_MAX: 0.92, // 다 고치지 않고 조금 남긴다
  MANUAL_FLOOR: 0.7, // 화이트밸런스만 자동 — 신뢰도가 낮아도 고치는 몫
  BRIGHT_BAND: 0.8, // 밝은 곳 기준(흰 종이) 분위수
} as const

/** 장면 판정 */
export const SCENE = {
  NIGHT_MID: [0.12, 0.26], // 중간 밝기가 이 사이면 0..1
  NIGHT_DARK: [0.45, 0.7], // 어두운 화소 비율
  NIGHT_LIGHT: [0.55, 0.85], // 불빛(99.9%)
  LOWKEY_MID: [0.18, 0.32],
  LOWKEY_LIGHT: [0.7, 0.9],
  LOWKEY_BRIGHT: [0.05, 0.2], // 밝은 곳이 넓으면 로우키가 아니다
  HIGHKEY_MID: [0.62, 0.78],
  HIGHKEY_FLOOR: [0.25, 0.45], // 5% 밝기
  HIGHKEY_CLIP: [0.03, 0.12], // 넘친 곳이 넓으면 하이키가 아니라 노출 과다
  UNDER_MID: [0.22, 0.38],
  UNDER_TOP: [0.6, 0.85], // 99% 밝기가 낮아야 노출 부족
  OVER_MID: [0.6, 0.78],
  OVER_FLOOR: [0.08, 0.3],
  BACKLIT_BRIGHT: [0.08, 0.3],
  BACKLIT_DARK: [0.2, 0.45],
  BACKLIT_CENTER: [-0.02, 0.1], // 전체 − 가운데 밝기
  HAZE_VEIL: [0.1, 0.4], // 어두운 채널 / 대기광
  HAZE_SPAN: [0.55, 0.8], // 대비 폭이 넓으면 안개가 아니다
  HAZE_FLOOR: [0.1, 0.28], // 1% 밝기 — 진짜 검정이 있으면 안개가 아니다(눈밭 · 하이키와 가른다)
  FLAG: 0.5,
  SKIN_HUE: [6, 44],
  SKIN_SAT: [0.16, 0.62],
  SKIN_VAL: [0.3, 0.97],
  SKY_HUE: [190, 255],
  SKY_SAT: 0.18,
  SKY_VAL: 0.42,
  SKY_TOP: 0.65, // 위쪽 이만큼에서만 하늘
  GREEN_HUE: [65, 165],
  GREEN_SAT: 0.2,
  NOISE_EST: [0.004, 0.02], // 평평한 곳 잔차
  PAPER_NARROW: [0.12, 0.25], // 흰 배경 — 밝은 절반의 밝기가 고르다(p90 − p50)
  PAPER_MID: [0.3, 0.45],
  PAPER_SAT: [0.25, 0.4], // 밝은 절반의 채도가 낮다
  NOISE_EST_WEIGHT: 0.8,
  ISO: [400, 12800],
  DUSK_MID: [0.24, 0.36], // 어두운 장면 — 중간 밝기
  DUSK_BRIGHT: [0.05, 0.2], // 밝은 곳이 넓으면 어두운 장면이 아니라 역광 · 불빛
  DUSK_EV: [8.5, 11.5], // 장면 밝기(EV100): 이보다 낮으면 저녁 · 실내, 높으면 낮(노출 실수)
  DUSK_UNKNOWN: 1, // 촬영값이 없으면 어두운 장면으로 본다
} as const

/** 밝기 풀이 */
export const TONE = {
  TARGET_MID: 0.46, // 중간 회색 18% 의 표시값 근처
  MID_MEDIAN_WEIGHT: 0.6, // 중간 밝기 = 중앙값 × 이 값 + 평균 × 나머지
  MID_DEADBAND: 0.035,
  PULL_KEEP: 0.7, // 끝까지 쓴 히스토그램(일부러인 밝기)은 덜 당긴다
  PULL_FIX: 0.92, // 한쪽으로 몰린 히스토그램(노출 실수)은 거의 다
  HEADROOM: [0.7, 0.95], // 99% 밝기 — 위가 비었는지
  FOOTROOM: [0.03, 0.2], // 1% 밝기 — 아래가 비었는지
  DARKEN_TOP: [0.5, 0.74], // 밝은 곳이 아예 없는 사진만 어둡게 하지 않는다(내린 끝점은 화이트가 다시 편다)
  FREE_MIN: 0.2, // 넘치지 않은 화소가 이만큼은 있어야 그것만으로 잰다
  NIGHT_FLOOR: 0.13, // 야경 중간 밝기 하한
  NIGHT_EV_MAX: 0.5,
  EXPOSURE_SHARE: 0.5, // 끝까지 쓴 히스토그램을 밝힐 때 노출이 맡는 몫(나머지는 그림자)
  CLIP_KEEP: 0.5, // 넘친 곳이 넓으면 덜 어둡게(넘친 흰색이 회색이 된다)
  CLIP_AREA: [0.03, 0.25],
  LOWKEY_TARGET: 0.3,
  HIGHKEY_CEIL: 0.84,
  HAZE_KEEP: 0.6, // 안개 낀 사진의 밝기는 이만큼 지킨다(걷는 일은 디헤이즈가)
  SHADOW_Q: 0.25, // 그림자가 맡는 몫을 재는 분위수
  SKIN_TARGET: 0.66, // 피부 밝기 목표
  SKIN_WEIGHT: 0.7, // 피부가 넓을 때 피부 밝기를 따르는 몫
  SKIN_MID: [0.3, 0.7],
  EV_MIN: -2.5,
  EV_MAX: 3,
  HOT_LEVEL: 0.985, // 넘침 직전
  HOT_ALLOW: 0.004, // 새로 넘쳐도 되는 비율
  HOT_GROW: 0.002,
  HL_LIMIT: 70, // 하이라이트 자동 한계(−)
  HL_GUARD: 40, // 노출을 올릴 때 하이라이트로 막아 줄 수 있다고 보는 양
  HL_EFFECT: 0.002, // 하이라이트를 내려도 넘침이 이만큼도 안 줄면 쓰지 않는다
  HL_MASS: [0.03, 0.3], // 밝은 화소 비율 → 하이라이트 보호
  HL_MASS_MAX: 34,
  HL_HIGHKEY_KEEP: 0.7,
  SH_LIMIT: 70,
  SH_MASS: [0.06, 0.4], // 어두운 화소 비율 → 그림자 열기
  SH_MASS_MAX: 38,
  SH_NIGHT_KEEP: 0.7, // 야경 · 로우키는 어둠을 지킨다
  SH_NIGHT_LIMIT: 25,
  SH_BACKLIT: 22,
  SPAN_TARGET: 0.62, // 5%..95% 폭
  SPAN_DEADBAND: 0.05, // 목표에서 이만큼 모자란 것까지는 그대로
  CONTRAST_GAIN: 150, // 모자란 폭 → 대비
  SPAN_HIGH: 0.84, // 이보다 넓으면 조금 뺀다
  SPAN_TOP: 0.97,
  CONTRAST_PULL: 0.6,
  CONTRAST_MAX: 45,
  CONTRAST_HIGHKEY_CUT: 0.7,
  CONTRAST_SKIN_CUT: 0.4,
  CONTRAST_SOFTEN: 14,
  SPAN_ROOM: [0.62, 0.88], // 컨셉 대비를 더할 여유
  WHITE_Q: 0.995,
  WHITE_TARGET: 0.955,
  BLACK_Q: 0.005,
  BLACK_TARGET: 0.03,
  ENDPOINT_PULL: 0.7,
  ENDPOINT_TOL: 0.015,
  WHITES_LIMIT: 40,
  BLACKS_LIMIT: 40,
  NIGHT_WHITE_KEEP: 0.6,
  NIGHT_BLACK_KEEP: 0.6,
  SOFT_BLACK_KEEP: 0.5, // 안개 · 하이키는 검정을 덜 누른다
  PASSES: 2,
  BISECT_STEPS: 8,
  ANCHOR_MIN: 0.15, // 흰 배경 점수가 이보다 낮으면 보통 풀이
  ANCHOR_EV: [-1, 2],
  ROOM_FLOOR: 0.25, // 컨셉 더하기의 최소 몫
  TARGET_RANGE: [0.04, 0.92],
  HL_ROOM: [0.01, 0.12], // 밝은 화소 비율 → 컨셉 하이라이트 몫
  SH_ROOM: [0.02, 0.2], // 어두운 화소 비율 → 컨셉 그림자 몫
  SH_SHARE_CUT: 0.6, // 이미 연 만큼 컨셉 그림자 몫을 줄이는 정도
  WHITE_ROOM: [0.9, 0.98], // 99.5% 밝기 → 컨셉 화이트 몫
  CRUSH_LEVEL: 0.02, // 뭉친 검정
  CRUSH_ROOM: [0.01, 0.06], // 뭉친 비율 → 컨셉 블랙 몫
  HAZE_BLACK_KEEP: 0.5,
  DUSK_EV_MAX: 0.8, // 어두운 장면(저녁 · 실내)의 노출 올림 상한
  DUSK_MID_GAIN: 1.6, // 어두운 장면의 중간 밝기 상한 = 기본 모습 × 이 값
  DUSK_CONTRAST_KEEP: 0.6, // 어두운 장면의 좁은 폭은 장면 성격
  DUSK_WHITE_KEEP: 0.6,
  DUSK_BLACK_KEEP: 0.3,
  DUSK_ENDPOINT_LIMIT: 25, // 어두운 장면의 화이트 · 블랙 한계
  DUSK_SHADOW_CUT: 0.4, // 어두운 장면에서 컨셉 그림자 몫을 줄이는 정도
} as const

/** 색 · 존재감 · 세부 */
export const COLOR = {
  SAT_TARGET: 0.45, // 가장 진한 색(채도 90%)의 목표 — 이보다 낮으면 색이 빠진 사진
  SAT_GRAY: [0.03, 0.1], // 이보다 낮으면 흑백 사진 — 건드리지 않는다
  VIBRANCE_GAIN: 38,
  VIBRANCE_MAX: 30,
  SAT_ROOM: [0.3, 0.55], // 이미 진하면 더하지 않는다
  WARM_ROOM: [0.1, 0.4], // 이미 따뜻하면 따뜻함을 덜 더한다
  DEHAZE_MAX: 50,
  DEHAZE_ADD_FLOOR: 0.35,
  SKIN_AREA: [0.05, 0.3], // 피부 비율 → 보호 세기
  VIBRANCE_SKIN_CUT: 0.5,
  CLARITY_NOISE_CUT: 0.5,
  SHARPEN_NOISE_CUT: 0.6,
  GRAIN_NOISE_CUT: 0.5,
  VIGNETTE_HIGHKEY_CUT: 0.6,
  RAW_SHARPEN: 35, // RAW 기본 선명(카메라가 하던 몫)
  RAW_COLOR_NR: 25,
  RAW_MASKING: 20,
  NR_MAX: 50,
  COLOR_NR_MAX: 40,
  MASKING_NOISE: 40,
  LIFT_NOISE: 0.35, // 밝게 올린 만큼 노이즈가 드러난다
  LIFT_FLOOR_EV: 1, // 이보다 많이 올리면 최소 노이즈 줄이기
  LIFT_FLOOR_NR: 10,
  NR_ADD_FLOOR: 0.4, // 컨셉 노이즈 줄이기의 최소 몫
  MASKING_SKIN: 30, // 피부가 넓으면 가장자리만 선명하게
} as const

/** 세기 */
export const STRENGTH = { MIN: 0, MAX: 150, DEFAULT: 100 } as const

/** 컨셉 추천 */
export const SUGGEST = { SKIN: 0.1, NATURE: 0.4, SCORE: 0.5 } as const
