// 대화창(native dialog). Esc · 바깥 누르기로 닫힌다(busy 동안은 닫기 단추만)
import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from 'react'
import { t } from '../i18n'
import { IconButton } from './Button'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  /** 아래 단추 줄 */
  footer?: ReactNode
  /** s = 좁게(확인), m = 보통, l = 넓게(미리보기가 있는 창) */
  size?: 's' | 'm' | 'l'
  /** 바쁜 동안 Esc · 바깥 누르기로 닫히지 않는다(닫기 단추는 된다) */
  busy?: boolean
  children: ReactNode
}

const LIGHT_DISMISS = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype

export function Dialog({ open, onClose, title, footer, size = 'm', busy = false, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const pressedOutside = useRef(false)
  // open 이 꺼져서 닫는 것은 onClose 로 다시 알리지 않는다(다른 창으로 바로 넘어갈 때)
  const silent = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) {
      silent.current = false
      el.showModal()
    } else if (!open && el.open) {
      silent.current = true
      el.close()
    }
  }, [open])

  const outside = (e: PointerEvent<HTMLDialogElement>): boolean => {
    const r = e.currentTarget.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      data-size={size}
      aria-labelledby={titleId}
      onClose={() => {
        if (silent.current) silent.current = false
        else onClose()
      }}
      onCancel={busy ? (e) => e.preventDefault() : undefined}
      {...({ closedby: busy ? 'none' : 'any' } as object)}
      onPointerDown={LIGHT_DISMISS ? undefined : (e) => (pressedOutside.current = outside(e))}
      onPointerUp={
        LIGHT_DISMISS
          ? undefined
          : (e) => {
              if (pressedOutside.current && outside(e) && !busy) e.currentTarget.close()
              pressedOutside.current = false
            }
      }
    >
      {open && (
        <>
          <header className="dialog-head">
            <h1 id={titleId} className="dialog-title">
              {title}
            </h1>
            <IconButton icon="close" label={t('닫기', 'Close')} onClick={() => ref.current?.close()} noTip />
          </header>
          <div className="dialog-body">{children}</div>
          {footer && <footer className="dialog-foot">{footer}</footer>}
        </>
      )}
    </dialog>
  )
}
