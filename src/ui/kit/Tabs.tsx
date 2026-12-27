// 탭 줄 · 고르는 칸. 화살표 키로 옮긴다
import type { KeyboardEvent } from 'react'
import { Icon, type IconName } from './icons'

export interface TabItem<T extends string> {
  id: T
  label: string
  icon?: IconName
  disabled?: boolean
}

export interface TabsProps<T extends string> {
  items: TabItem<T>[]
  value: T
  onChange: (id: T) => void
  /** 읽어 주는 이름 */
  label: string
  /** bar = 패널 탭, pill = 작은 고르는 칸 */
  variant?: 'bar' | 'pill'
  /** 탭이 여는 칸의 id 앞머리 — 칸은 id={`${panelId}-${tab}`} 와 role="tabpanel" 을 단다 */
  panelId?: string
}

export function Tabs<T extends string>({ items, value, onChange, label, variant = 'bar', panelId }: TabsProps<T>) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const usable = items.filter((x) => !x.disabled)
    let next: TabItem<T> | undefined
    if (dir !== 0) {
      const i = usable.findIndex((x) => x.id === value)
      next = usable[(i + dir + usable.length) % usable.length]
    } else if (e.key === 'Home') next = usable[0]
    else if (e.key === 'End') next = usable[usable.length - 1]
    if (!next) return
    e.preventDefault()
    onChange(next.id)
    const el = e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)
    el?.focus()
  }
  return (
    <div className="tabs" role="tablist" aria-label={label} data-variant={variant} onKeyDown={onKey}>
      {items.map((it) => {
        const selected = it.id === value
        return (
          <button
            key={it.id}
            type="button"
            role="tab"
            className="tab"
            data-tab={it.id}
            id={panelId ? `${panelId}-tab-${it.id}` : undefined}
            aria-controls={panelId && selected ? `${panelId}-${it.id}` : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={it.disabled}
            onClick={() => onChange(it.id)}
          >
            {it.icon && <Icon name={it.icon} />}
            <span className="tab-label">{it.label}</span>
          </button>
        )
      })}
    </div>
  )
}
