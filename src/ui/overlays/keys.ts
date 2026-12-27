// 오버레이 단축키가 같이 쓰는 판정
export const isTyping = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  return el instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button', 'file'].includes(el.type)
}

/** 화살표를 스스로 쓰는 부품 */
export const usesArrows = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement && (el instanceof HTMLInputElement || el.matches('[role="tab"], [role^="menuitem"], [role="slider"], [role="option"], [role="radio"]'))

/** Enter · Space 를 스스로 쓰는 부품 */
export const usesEnter = (el: EventTarget | null): boolean => el instanceof HTMLElement && (isTyping(el) || el.matches('button, a, summary, [role="button"], [role="tab"], [role^="menuitem"]'))

export const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}
