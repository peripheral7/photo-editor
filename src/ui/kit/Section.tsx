// 접는 구역: 제목 · 바뀜 점 · 구역 처음으로 · 눈(켜고 끄기)
import { useId, type ReactNode } from 'react'
import { editor, useChanged, useEditor, useEnabled } from '../../state'
import { t } from '../i18n'
import { IconButton } from './Button'
import { Icon } from './icons'

export interface SectionProps {
  /** 접힘을 기억하는 열쇠(앱 안에서 하나뿐인 이름) */
  id: string
  title: string
  /** 기본값과 다르면 true → 제목 옆 점 */
  changed?: boolean
  /** 주면 「이 구역 처음으로」 단추가 생긴다(바뀌었을 때만 보임) */
  onReset?: () => void
  /** 주면 눈 단추가 생긴다 */
  enabled?: boolean
  onToggle?: (on: boolean) => void
  /** 처음에 접어 둘지 */
  defaultCollapsed?: boolean
  /** 제목 줄 오른쪽에 더 놓을 것 */
  aside?: ReactNode
  children: ReactNode
}

export function Section({ id, title, changed, onReset, enabled = true, onToggle, defaultCollapsed = false, aside, children }: SectionProps) {
  const bodyId = useId()
  const collapsed = useEditor((s) => s.collapsed[id] ?? defaultCollapsed)
  return (
    <section className="section" data-collapsed={collapsed || undefined} data-off={!enabled || undefined}>
      <header className="section-head">
        <button type="button" className="section-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={() => editor().setCollapsed(id, !collapsed)}>
          <Icon name="chevron" className="section-chevron" />
          <span className="section-title">{title}</span>
          {changed && <span className="section-dot" role="img" aria-label={t('바뀜', 'Edited')} />}
        </button>
        <div className="section-actions">
          {aside}
          {onReset && changed && <IconButton icon="reset" size="s" label={t(`${title} 처음으로`, `Reset ${title}`)} onClick={onReset} />}
          {onToggle && (
            <IconButton
              icon={enabled ? 'eye' : 'eyeOff'}
              size="s"
              label={enabled ? t(`${title} 끄기`, `Turn off ${title}`) : t(`${title} 켜기`, `Turn on ${title}`)}
              pressed={!enabled}
              onClick={() => onToggle(!enabled)}
            />
          )}
        </div>
      </header>
      {!collapsed && (
        <div className="section-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  )
}

export interface ParamSectionProps {
  id: string
  title: string
  /** 이 구역이 맡는 편집값 경로들. 예: ['light'] · ['effects.grain', 'effects.grainSize', 'effects.grainRough'] */
  paths: string[]
  /** 눈 단추를 둘지(기본 true) */
  eye?: boolean
  defaultCollapsed?: boolean
  aside?: ReactNode
  children: ReactNode
}

/** 스토어에 바로 묶인 구역: 바뀜 점 · 처음으로 · 눈이 paths 를 따라간다 */
export function ParamSection({ id, title, paths, eye = true, defaultCollapsed, aside, children }: ParamSectionProps) {
  const changed = useChanged(paths)
  const enabled = useEnabled(paths)
  return (
    <Section
      id={id}
      title={title}
      changed={changed}
      onReset={() => editor().resetPaths(paths, t(`${title} 처음으로`, `Reset ${title}`))}
      enabled={enabled}
      onToggle={eye ? (on) => editor().setEnabled(paths, on) : undefined}
      defaultCollapsed={defaultCollapsed}
      aside={aside}
    >
      {children}
    </Section>
  )
}
