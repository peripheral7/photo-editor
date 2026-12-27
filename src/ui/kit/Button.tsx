import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Icon, type IconName } from './icons'

type Native = ButtonHTMLAttributes<HTMLButtonElement>

export interface ButtonProps extends Native {
  /** primary = 화면의 주 단추(하나만) */
  variant?: 'default' | 'primary' | 'ghost' | 'danger'
  size?: 's' | 'm'
  icon?: IconName
  /** 켜고 끄는 단추면 지금 상태 */
  pressed?: boolean
  /** 칸을 가득 채움 */
  block?: boolean
  children?: ReactNode
}

export function Button({ variant = 'default', size = 'm', icon, pressed, block, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={['btn', className].filter(Boolean).join(' ')}
      data-variant={variant}
      data-size={size}
      data-block={block || undefined}
      aria-pressed={pressed}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      {children !== undefined && <span className="btn-label">{children}</span>}
    </button>
  )
}

export interface IconButtonProps extends Native {
  icon: IconName
  /** 이름(읽어 주는 글 + 풍선 글) */
  label: string
  /** 풍선 글에 덧붙는 단축키 */
  shortcut?: string
  pressed?: boolean
  size?: 's' | 'm'
  /** 풍선 글 끔 */
  noTip?: boolean
}

export function IconButton({ icon, label, shortcut, pressed, size = 'm', noTip, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      className={['icon-btn', className].filter(Boolean).join(' ')}
      data-size={size}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={noTip ? undefined : shortcut ? `${label} (${shortcut})` : label}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  )
}
