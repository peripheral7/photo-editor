// 알림. 띄우기: editor().toast('글', 'ok' | 'info' | 'error', { label, run })
import { useEffect } from 'react'
import { editor, useEditor, type ToastItem } from '../../state'
import { t } from '../i18n'
import { Icon } from './icons'

const STAY_MS = 4200
const STAY_ERROR_MS = 7500

function Toast({ item }: { item: ToastItem }) {
  useEffect(() => {
    const timer = setTimeout(() => editor().dismissToast(item.id), item.kind === 'error' ? STAY_ERROR_MS : STAY_MS)
    return () => clearTimeout(timer)
  }, [item.id, item.kind])
  return (
    <div className="toast" data-kind={item.kind} role={item.kind === 'error' ? 'alert' : 'status'}>
      <span className="toast-text">{item.text}</span>
      {item.action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            item.action?.run()
            editor().dismissToast(item.id)
          }}
        >
          {item.action.label}
        </button>
      )}
      <button type="button" className="toast-close" aria-label={t('닫기', 'Dismiss')} onClick={() => editor().dismissToast(item.id)}>
        <Icon name="close" />
      </button>
    </div>
  )
}

export function Toaster() {
  const toasts = useEditor((s) => s.toasts)
  return (
    <div className="toaster">
      {toasts.map((item) => (
        <Toast key={item.id} item={item} />
      ))}
    </div>
  )
}
