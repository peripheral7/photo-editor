// 시험 파일 자리
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const OUT = join(ROOT, 'tests/out/rawq3')
/** 사용자의 사진(git 밖) */
export const BIG = join(ROOT, 'tests/assets/big')
export const SET = join(BIG, 'set')
export const BIG_DNG = join(BIG, 'big.dng')
export const ASSETS = join(ROOT, 'tests/decode/assets')
