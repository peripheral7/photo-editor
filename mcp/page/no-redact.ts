// 가리기 대역 — MCP 서버는 가리기를 그리지 않는다(범위 밖). src/export/render 의 '../redact/session' 자리에 묶인다
import type { EditParams, Renderer } from '../../src/core/types'

export async function holdRedact(_renderer: Renderer, params: EditParams): Promise<() => void> {
  if (params.redact.some((x) => x.on)) throw new Error('redact: not supported in the MCP server')
  return () => {}
}
