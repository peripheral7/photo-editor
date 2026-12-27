// 단추에서 펼치는 메뉴(popover). 화살표 · Home · End · Esc, 바깥을 누르면 닫힌다
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon, type IconName } from './icons'

export interface MenuItem {
  id: string
  label: string
  icon?: IconName
  /** 오른쪽에 보이는 단축키 글 */
  shortcut?: string
  /** 켜고 끄는 항목이면 지금 상태 */
  checked?: boolean
  disabled?: boolean
  onSelect: () => void
}

export interface MenuProps {
  /** 단추 이름(읽어 주는 글 + 풍선 글) */
  label: string
  icon?: IconName
  /** 단추에 보일 글(없으면 아이콘만) */
  text?: ReactNode
  /** 'sep' = 구분선 */
  items: (MenuItem | 'sep')[]
  className?: string
}

const ANCHORED = typeof CSS !== 'undefined' && CSS.supports('position-area: block-end')

export function Menu({ label, icon = 'more', text, items, className }: MenuProps) {
  const id = useId()
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const byKeyboard = useRef(false)
  const [open, setOpen] = useState(false)

  const itemEls = (): HTMLElement[] => Array.from(popRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])

  const onToggle = (next: boolean): void => {
    setOpen(next)
    const pop = popRef.current
    const btn = btnRef.current
    if (!next || !pop || !btn) return
    if (!ANCHORED) {
      // 닻 배치가 없는 브라우저: 단추 아래, 화면 안으로
      const r = btn.getBoundingClientRect()
      const w = pop.offsetWidth
      const h = pop.offsetHeight
      const left = Math.min(window.innerWidth - w - 6, Math.max(6, r.right - w))
      const top = r.bottom + 4 + h <= window.innerHeight - 6 ? r.bottom + 4 : Math.max(6, r.top - 4 - h)
      pop.style.left = `${Math.round(left)}px`
      pop.style.top = `${Math.round(top)}px`
    }
    if (byKeyboard.current) itemEls()[0]?.focus()
    byKeyboard.current = false
  }

  const close = (): void => {
    const pop = popRef.current
    if (pop?.matches(':popover-open')) pop.hidePopover()
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const els = itemEls()
    const i = els.indexOf(document.activeElement as HTMLElement)
    let next = -1
    if (e.key === 'ArrowDown') next = (i + 1) % els.length
    else if (e.key === 'ArrowUp') next = (i - 1 + els.length) % els.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = els.length - 1
    else if (e.key === 'Tab') close()
    if (next < 0) return
    e.preventDefault()
    els[next]?.focus()
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={[text ? 'btn' : 'icon-btn', className].filter(Boolean).join(' ')}
        data-variant={text ? 'ghost' : undefined}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tip={open ? undefined : label}
        popoverTarget={id}
        onClick={(e) => (byKeyboard.current = e.detail === 0)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown') return
          e.preventDefault()
          if (open) itemEls()[0]?.focus()
          else {
            byKeyboard.current = true
            popRef.current?.showPopover()
          }
        }}
      >
        <Icon name={icon} />
        {text && <span className="btn-label">{text}</span>}
      </button>
      <div ref={popRef} id={id} popover="auto" className="menu" data-anchored={ANCHORED || undefined} onToggle={(e) => onToggle(e.newState === 'open')}>
        <div role="menu" aria-label={label} className="menu-list" onKeyDown={onKey}>
          {items.map((it, i) =>
            it === 'sep' ? (
              <hr key={`sep-${i}`} className="menu-sep" aria-hidden="true" />
            ) : (
              <button
                key={it.id}
                type="button"
                className="menu-item"
                role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={it.checked}
                disabled={it.disabled}
                tabIndex={-1}
                onPointerMove={(e) => e.currentTarget.focus()}
                onClick={() => {
                  close()
                  it.onSelect()
                }}
              >
                <span className="menu-lead">{it.checked ? <Icon name="check" /> : it.icon ? <Icon name={it.icon} /> : null}</span>
                <span className="menu-label">{it.label}</span>
                {it.shortcut && (
                  <span className="menu-hint num" aria-hidden="true">
                    {it.shortcut}
                  </span>
                )}
              </button>
            ),
          )}
        </div>
      </div>
    </>
  )
}
