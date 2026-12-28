// 위 띠: 열기 · 파일 이름 · 실행 취소/다시 · 전후 · 처음으로 · 설정 복사/붙여넣기 · 프리셋 · 내보내기 · 한/영 · 단축키
import { editor, useDoc, useEditor, useImageReady } from '../state'
import { pickFiles } from './files'
import { setLang, t, useLang } from './i18n'
import { promptInstall, useCanInstall } from './install'
import { Button, IconButton, Menu, type MenuItem } from './kit'
import { AUTO_TOGGLE_KEY, autoConceptFor, conceptName, toggleAuto } from './panels/autoSession'
import { MOD, resetWithUndo } from './shortcuts'

export function TopBar() {
  const lang = useLang()
  const doc = useDoc()
  const hasDoc = doc !== null
  const ready = useImageReady()
  const canUndo = useEditor((s) => s.canUndo())
  const canRedo = useEditor((s) => s.canRedo())
  const before = useEditor((s) => s.flags.before)
  const split = useEditor((s) => s.flags.split !== null)
  const clipWarn = useEditor((s) => s.flags.clipWarn)
  const hasClip = useEditor((s) => s.clipboard !== null)
  const canInstall = useCanInstall()
  const install = (): void => void promptInstall()
  const autoOn = !!doc?.auto.concept
  const canAuto = ready && !!doc?.stats
  const autoLabel = autoOn ? `${t('자동조정 켜짐', 'Auto on')} · ${conceptName(autoConceptFor(doc))}` : t('자동조정 꺼짐', 'Auto off')
  const s = editor()
  const otherLang = lang === 'ko' ? 'en' : 'ko'
  const langLabel = lang === 'ko' ? 'English' : '한국어'

  const more: (MenuItem | 'sep')[] = [
    { id: 'split', label: t('전후 나눠 보기', 'Split before / after'), icon: 'split', checked: split, disabled: !ready, onSelect: () => s.toggleFlag('split') },
    { id: 'clip', label: t('넘침 경고', 'Clipping warning'), icon: 'clip', checked: clipWarn, disabled: !ready, onSelect: () => s.toggleFlag('clipWarn') },
    'sep',
    { id: 'reset', label: t('처음으로', 'Reset all'), icon: 'reset', disabled: !hasDoc, onSelect: resetWithUndo },
    { id: 'copy', label: t('설정 복사', 'Copy settings'), icon: 'copy', disabled: !hasDoc, onSelect: () => s.copySettings() },
    { id: 'paste', label: t('설정 붙여넣기', 'Paste settings'), icon: 'paste', disabled: !hasDoc || !hasClip, onSelect: () => s.pasteSettings() },
    { id: 'presets', label: t('내 프리셋', 'My presets'), icon: 'preset', disabled: !hasDoc, onSelect: () => s.openDialog('presets') },
    'sep',
    { id: 'lang', label: langLabel, icon: 'globe', onSelect: () => setLang(otherLang) },
    { id: 'keys', label: t('단축키', 'Shortcuts'), icon: 'keyboard', onSelect: () => s.openDialog('shortcuts') },
  ]
  if (canInstall) more.push({ id: 'install', label: t('바탕화면에 설치', 'Install on desktop'), icon: 'install', onSelect: install })

  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="topbar-brand">{t('현상실', 'Darkroom')}</span>
        <Button className="topbar-open" icon="open" aria-label={t('사진 열기', 'Open photos')} data-tip={`${t('사진 열기', 'Open photos')} (${MOD}+O)`} onClick={() => pickFiles()}>
          {t('열기', 'Open')}
        </Button>
        {doc && (
          <span className="topbar-name" title={doc.name}>
            {doc.name}
          </span>
        )}
      </div>

      <div className="topbar-tools" role="toolbar" aria-label={t('편집 도구', 'Edit tools')}>
        <IconButton icon="undo" label={t('실행 취소', 'Undo')} shortcut={`${MOD}+Z`} disabled={!canUndo} onClick={() => s.undo()} />
        <IconButton icon="redo" label={t('다시 실행', 'Redo')} shortcut={`${MOD}+Shift+Z`} disabled={!canRedo} onClick={() => s.redo()} />
        <span className="topbar-gap" />
        <IconButton className="topbar-auto" icon="auto" label={autoLabel} shortcut={AUTO_TOGGLE_KEY} pressed={autoOn} disabled={!canAuto} onClick={() => toggleAuto()} />
        <IconButton icon="compare" label={t('보정 전 보기', 'Show before')} shortcut="\" pressed={before} disabled={!ready} onClick={() => s.toggleFlag('before')} />
        <IconButton className="wide-only" icon="split" label={t('전후 나눠 보기', 'Split before / after')} shortcut="Y" pressed={split} disabled={!ready} onClick={() => s.toggleFlag('split')} />
        <IconButton className="wide-only" icon="clip" label={t('넘침 경고', 'Clipping warning')} shortcut="J" pressed={clipWarn} disabled={!ready} onClick={() => s.toggleFlag('clipWarn')} />
        <span className="topbar-gap wide-only" />
        <IconButton className="wide-only" icon="reset" label={t('처음으로', 'Reset all')} shortcut="R" disabled={!hasDoc} onClick={resetWithUndo} />
        <IconButton className="wide-only" icon="copy" label={t('설정 복사', 'Copy settings')} shortcut={`${MOD}+C`} disabled={!hasDoc} onClick={() => s.copySettings()} />
        <IconButton className="wide-only" icon="paste" label={t('설정 붙여넣기', 'Paste settings')} shortcut={`${MOD}+V`} disabled={!hasDoc || !hasClip} onClick={() => s.pasteSettings()} />
        <IconButton className="wide-only" icon="preset" label={t('내 프리셋', 'My presets')} disabled={!hasDoc} onClick={() => s.openDialog('presets')} />
      </div>

      <div className="topbar-right">
        <Button className="topbar-export" variant="primary" icon="export" disabled={!ready} aria-label={t('내보내기', 'Export')} data-tip={`${t('내보내기', 'Export')} (${MOD}+E)`} onClick={() => s.openDialog('export')}>
          {t('내보내기', 'Export')}
        </Button>
        <Button className="wide-only" variant="ghost" aria-label={t('English 로 바꾸기', '한국어로 바꾸기')} onClick={() => setLang(otherLang)}>
          {lang === 'ko' ? 'EN' : '한'}
        </Button>
        {canInstall && <IconButton className="wide-only" icon="install" label={t('바탕화면에 설치', 'Install on desktop')} onClick={install} />}
        <IconButton className="wide-only" icon="keyboard" label={t('단축키', 'Shortcuts')} shortcut="?" onClick={() => s.openDialog('shortcuts')} />
        <Menu className="narrow-only" label={t('더 보기', 'More')} items={more} />
      </div>
    </header>
  )
}
