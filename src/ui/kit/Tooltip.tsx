// 풍선 글. 요소에 data-tip="글" 만 달면 뜬다(IconButton 은 알아서 단다).
// 마우스를 올리거나 키보드 초점이 가면 뜨고, Esc · 누르기 · 벗어나면 사라진다. 터치에서는 뜨지 않는다.
import { cloneElement, useEffect, useRef, type ReactElement } from 'react'

const SHOW_DELAY = 450
const WARM_MS = 400
const GAP = 8
const EDGE = 6

export function TooltipLayer() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const tip = ref.current
    if (!tip) return
    const canPopover = typeof tip.showPopover === 'function'
    let target: Element | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let hiddenAt = 0

    const place = (): void => {
      if (!target) return
      const r = target.getBoundingClientRect()
      const w = tip.offsetWidth
      const h = tip.offsetHeight
      const below = r.bottom + GAP + h <= window.innerHeight - EDGE
      const top = below ? r.bottom + GAP : Math.max(EDGE, r.top - GAP - h)
      const left = Math.min(window.innerWidth - EDGE - w, Math.max(EDGE, r.left + r.width / 2 - w / 2))
      tip.style.left = `${Math.round(left)}px`
      tip.style.top = `${Math.round(top)}px`
    }

    const hide = (): void => {
      if (timer) clearTimeout(timer)
      timer = null
      if (!target) return
      target = null
      hiddenAt = performance.now()
      tip.removeAttribute('data-show')
      if (canPopover && tip.matches(':popover-open')) tip.hidePopover()
    }

    const show = (el: Element): void => {
      const text = el.getAttribute('data-tip')
      if (!text || !el.isConnected) return
      target = el
      tip.textContent = text
      if (canPopover && !tip.matches(':popover-open')) tip.showPopover()
      tip.setAttribute('data-show', '')
      place()
    }

    const want = (el: Element | null, now: boolean): void => {
      if (el === target) return
      hide()
      if (!el) return
      const delay = now || performance.now() - hiddenAt < WARM_MS ? 0 : SHOW_DELAY
      timer = setTimeout(() => show(el), delay)
    }

    const tipOf = (node: EventTarget | null): Element | null => (node instanceof Element ? node.closest('[data-tip]') : null)

    const onOver = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') return
      const el = tipOf(e.target)
      // 풍선 위에 머무는 동안은 그대로
      if (!el && e.target instanceof Node && tip.contains(e.target)) return
      want(el, false)
    }
    const onFocus = (e: FocusEvent): void => {
      const el = tipOf(e.target)
      if (el && e.target instanceof Element && e.target.matches(':focus-visible')) want(el, true)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide()
    }

    document.addEventListener('pointerover', onOver)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', hide)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      hide()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [])

  // 이름이 이미 단추에 있으니 읽어 주는 글에서는 뺀다
  return <div ref={ref} className="tooltip" popover="manual" aria-hidden="true" />
}

/** 자식 하나에 풍선 글을 단다 */
export function Tooltip({ label, children }: { label: string; children: ReactElement<{ 'data-tip'?: string }> }) {
  return cloneElement(children, { 'data-tip': label })
}
