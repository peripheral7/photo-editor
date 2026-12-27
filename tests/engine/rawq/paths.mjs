// 시험 파일 자리
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const OUT = join(ROOT, 'tests/out/rawq')
/** 사용자의 사진(git 밖) */
export const NEF = join(ROOT, 'tests/assets/big/MCG_4583.NEF')
export const RAMP = join(ROOT, 'tests/decode/assets/ramp.dng')
export const SCENE_DNG = join(ROOT, 'tests/decode/assets/scene.dng')
export const BIG_DNG = join(ROOT, 'tests/assets/big/big.dng')
