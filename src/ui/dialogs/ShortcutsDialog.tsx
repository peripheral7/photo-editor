// 단축키 안내 창 — 목록은 shortcuts.ts 의 SHORTCUTS 그대로
import { LICENSES_URL } from '../EmptyState'
import { tx, t } from '../i18n'
import { Dialog } from '../kit'
import { SHORTCUTS, SHORTCUT_GROUPS } from '../shortcuts'

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title={t('단축키', 'Keyboard shortcuts')} size="l">
      <div className="keys">
        {SHORTCUT_GROUPS.map((g) => (
          <section key={g.id} className="keys-group">
            <h2 className="panel-group-title">{tx(g.name)}</h2>
            <dl className="keys-list">
              {SHORTCUTS.filter((k) => k.group === g.id).map((k) => (
                <div key={k.keys.join()} className="keys-row">
                  <dt>{tx(k.label)}</dt>
                  <dd>
                    {k.keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="panel-hint">{t('슬라이더를 두 번 누르면 처음 값으로 돌아가요. 사진을 길게 누르면 원본이 보여요.', 'Double-click a slider to reset it. Press and hold the photo to see the original.')}</p>
      <p className="panel-hint">
        <a className="empty-link" href={LICENSES_URL} target="_blank" rel="noopener noreferrer">
          {t('오픈소스 고지', 'Open-source notices')}
        </a>
      </p>
    </Dialog>
  )
}
