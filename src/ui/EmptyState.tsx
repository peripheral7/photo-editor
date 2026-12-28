// 빈 화면: 끌어다 놓기 · 고르기 · 붙여넣기 안내와 지원 형식
import { pickFiles } from './files'
import { t } from './i18n'
import { promptInstall, useCanInstall } from './install'
import { Button } from './kit'
import { MOD } from './shortcuts'

const RAW_FORMATS = 'NEF · CR2 · CR3 · ARW · RAF · DNG · ORF · RW2 · PEF'
const PLAIN_FORMATS = 'JPG · PNG · WebP · AVIF · HEIC · TIFF'
/** public/licenses.txt — 하위 경로에 올려도 맞게 */
export const LICENSES_URL = `${import.meta.env.BASE_URL}licenses.txt`

export function EmptyState() {
  const canInstall = useCanInstall()
  return (
    <div className="empty">
      <div className="empty-box">
        <h1 className="empty-title">{t('사진을 여기에 놓으세요', 'Drop photos here')}</h1>
        <p className="empty-sub">{t(`여러 장을 한꺼번에 열 수 있어요. 복사한 사진은 ${MOD}+V 로 붙여 넣어요.`, `You can open several at once. Paste a copied photo with ${MOD}+V.`)}</p>
        <Button variant="primary" icon="open" onClick={() => pickFiles()}>
          {t('사진 고르기', 'Choose photos')}
        </Button>
        {canInstall && (
          <Button variant="ghost" icon="install" data-tip={t('앱처럼 따로 열고, 인터넷 없이도 써요', 'Opens like an app and works offline')} onClick={() => void promptInstall()}>
            {t('바탕화면에 설치', 'Install on desktop')}
          </Button>
        )}
        <dl className="empty-formats">
          <div>
            <dt>RAW</dt>
            <dd>{RAW_FORMATS}</dd>
          </div>
          <div>
            <dt>{t('사진', 'Photos')}</dt>
            <dd>{PLAIN_FORMATS}</dd>
          </div>
        </dl>
        <p className="empty-note">{t('사진은 이 기기 안에서만 처리해요.', 'Photos never leave this device.')}</p>
        <p className="empty-note">
          <a className="empty-link" href={LICENSES_URL} target="_blank" rel="noopener noreferrer">
            {t('오픈소스 고지', 'Open-source notices')}
          </a>
        </p>
      </div>
    </div>
  )
}
