// 대화창 안 작은 부품: 체크 칸 · 창 안 알림(창이 떠 있는 동안에는 바깥 알림이 가려져 눌리지 않는다)
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '../kit'

export function Check({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className="check xf-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span>{children}</span>
    </label>
  )
}

export interface NoticeData {
  kind: 'ok' | 'info' | 'error'
  text: string
  action?: { label: string; run: () => void }
}

/** 실패가 아닌 알림이 머무는 시간 */
const NOTICE_MS = 7000

/** 창 안 알림 하나. 실패는 다음 알림이 올 때까지 남는다 */
export function useNotice(): [NoticeData | null, (n: NoticeData | null) => void] {
  const [notice, setNotice] = useState<NoticeData | null>(null)
  useEffect(() => {
    if (!notice || notice.kind === 'error') return
    const timer = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])
  return [notice, useCallback((n: NoticeData | null) => setNotice(n), [])]
}

export function Notice({ data, onAction }: { data: NoticeData; onAction: () => void }) {
  return (
    <div className="xf-notice" role={data.kind === 'error' ? 'alert' : 'status'} data-kind={data.kind}>
      <span className="xf-notice-text">{data.text}</span>
      {data.action && (
        <Button
          size="s"
          onClick={() => {
            data.action?.run()
            onAction()
          }}
        >
          {data.action.label}
        </Button>
      )}
    </div>
  )
}
