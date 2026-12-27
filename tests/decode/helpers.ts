// 시험 도우미 — 시험 파일 읽기(vitest, Node)

/** tests/decode/assets 의 파일 바이트 */
export async function readAsset(name: string): Promise<Uint8Array> {
  // 타입 묶음(@types/node) 없이 돌도록 이름을 이어 붙여 부른다
  const fs = await import(/* @vite-ignore */ 'node:' + 'fs')
  const buf: Uint8Array = fs.readFileSync(new URL(`./assets/${name}`, import.meta.url))
  // 풀(pool) 버퍼의 조각일 수 있어 따로 베낀다
  return new Uint8Array(buf)
}

export async function readExpected(): Promise<{
  neutralD65: number[]
  neutralTungsten: number[]
  deepSize: [number, number]
  deepPoints: [number, number, number[]][]
}> {
  return JSON.parse(new TextDecoder().decode(await readAsset('expected.json')))
}
