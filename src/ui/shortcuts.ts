// 단축키 한 곳: 목록(안내 창이 그대로 보여 준다) + 처리
import { useEffect } from 'react'
import type { LocalText } from '../core/types'
import { editor, type PanelTab } from '../state'
import { pickFiles, takeFiles } from './files'
import { t } from './i18n'
import { isTyping, usesArrows } from './overlays/keys'
import { AUTO_TOGGLE_KEY, toggleAuto } from './panels/autoSession'

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
/** 화면에 적는 보조 키 이름 */
export const MOD = IS_MAC ? '⌘' : 'Ctrl'

export interface ShortcutInfo {
  keys: string[]
  label: LocalText
  group: 'file' | 'edit' | 'view' | 'tool' | 'crop'
}

export const SHORTCUT_GROUPS: { id: ShortcutInfo['group']; name: LocalText }[] = [
  { id: 'file', name: { ko: '파일', en: 'File' } },
  { id: 'edit', name: { ko: '편집', en: 'Edit' } },
  { id: 'view', name: { ko: '보기', en: 'View' } },
  { id: 'tool', name: { ko: '도구', en: 'Tools' } },
  { id: 'crop', name: { ko: '자르기 · 부분', en: 'Crop & masks' } },
]

export const SHORTCUTS: ShortcutInfo[] = [
  { group: 'file', keys: [`${MOD}+O`], label: { ko: '사진 열기', en: 'Open photos' } },
  { group: 'file', keys: [`${MOD}+E`], label: { ko: '내보내기', en: 'Export' } },
  { group: 'file', keys: ['←', '→'], label: { ko: '앞 · 뒤 사진', en: 'Previous / next photo' } },
  { group: 'edit', keys: [`${MOD}+Z`], label: { ko: '실행 취소', en: 'Undo' } },
  { group: 'edit', keys: [`${MOD}+Shift+Z`], label: { ko: '다시 실행', en: 'Redo' } },
  { group: 'edit', keys: [`${MOD}+C`], label: { ko: '설정 복사', en: 'Copy settings' } },
  { group: 'edit', keys: [`${MOD}+V`], label: { ko: '설정 붙여넣기 · 사진 붙여넣기', en: 'Paste settings / paste a photo' } },
  { group: 'edit', keys: [AUTO_TOGGLE_KEY], label: { ko: '자동조정 켜기 · 끄기', en: 'Turn auto on or off' } },
  { group: 'edit', keys: ['R'], label: { ko: '처음으로', en: 'Reset all' } },
  { group: 'view', keys: ['\\'], label: { ko: '누르는 동안 원본 보기', en: 'Hold to see the original' } },
  { group: 'view', keys: ['Y'], label: { ko: '전후 나눠 보기', en: 'Split before / after' } },
  { group: 'view', keys: ['J'], label: { ko: '넘침 경고', en: 'Clipping warning' } },
  { group: 'view', keys: ['0'], label: { ko: '창에 맞춤', en: 'Fit to window' } },
  { group: 'view', keys: ['1'], label: { ko: '100%', en: '100%' } },
  { group: 'view', keys: ['+', '-'], label: { ko: '확대 · 축소', en: 'Zoom in / out' } },
  { group: 'tool', keys: ['A'], label: { ko: '자동', en: 'Auto' } },
  { group: 'tool', keys: ['F'], label: { ko: '필터', en: 'Looks' } },
  { group: 'tool', keys: ['D'], label: { ko: '조정', en: 'Adjust' } },
  { group: 'tool', keys: ['C'], label: { ko: '자르기', en: 'Crop' } },
  { group: 'tool', keys: ['M'], label: { ko: '부분 보정', en: 'Masks' } },
  { group: 'tool', keys: ['W'], label: { ko: '흰색 고르기(스포이드)', en: 'White balance picker' } },
  { group: 'tool', keys: ['Esc'], label: { ko: '도구 끝내기 · 자르기 취소', en: 'Leave the tool / cancel crop' } },
  { group: 'crop', keys: ['Enter'], label: { ko: '자르기 적용', en: 'Apply crop' } },
  { group: 'crop', keys: ['←', '→', '↑', '↓'], label: { ko: '틀 조금씩 옮기기(Shift = 10)', en: 'Nudge the frame (Shift = 10)' } },
  { group: 'crop', keys: ['Alt+←', 'Alt+→', 'Alt+↑', 'Alt+↓'], label: { ko: '틀 크기 바꾸기', en: 'Resize the frame' } },
  { group: 'crop', keys: ['Space'], label: { ko: '누른 채 끌어 화면 옮기기', en: 'Hold and drag to pan' } },
  { group: 'crop', keys: ['O'], label: { ko: '부분 보정 범위 보기', en: 'Show mask area' } },
  { group: 'crop', keys: ['Delete'], label: { ko: '고른 부분 보정 · 기준선 지우기', en: 'Delete the selected mask or guide' } },
  { group: 'crop', keys: ['Esc'], label: { ko: '기준선 긋기 끝내기', en: 'Stop drawing guides' } },
  { group: 'tool', keys: ['?'], label: { ko: '단축키 안내', en: 'Keyboard shortcuts' } },
]

const TAB_KEYS: Record<string, PanelTab> = { a: 'auto', f: 'looks', d: 'adjust', m: 'mask' }
const ZOOM_STEP = 1.25

export function resetWithUndo(): void {
  const s = editor()
  if (!s.currentId) return
  s.resetAll()
  s.toast(t('처음 상태로 되돌렸어요.', 'Reset to the original.'), 'ok', { label: t('되돌리기', 'Undo'), run: () => editor().undo() })
}

export function useShortcuts(): void {
  useEffect(() => {
    let holding = false

    const release = (): void => {
      if (!holding) return
      holding = false
      editor().setFlags({ before: false })
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      const s = editor()
      if (s.dialog || e.defaultPrevented) return
      const typing = isTyping(e.target)
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const hasDoc = s.currentId !== null

      if (e.metaKey || e.ctrlKey) {
        if (e.altKey) return
        if (key === 'o') {
          e.preventDefault()
          pickFiles()
        } else if (typing) {
          return
        } else if (key === 'z') {
          e.preventDefault()
          if (e.shiftKey) s.redo()
          else s.undo()
        } else if (key === 'y') {
          e.preventDefault()
          s.redo()
        } else if (key === 'e' && hasDoc) {
          e.preventDefault()
          s.openDialog('export')
        } else if (key === 'c' && hasDoc && !e.shiftKey) {
          // 글을 골라 둔 때는 보통 복사
          if ((window.getSelection()?.toString() ?? '') !== '') return
          e.preventDefault()
          s.copySettings()
        }
        return
      }
      if (typing || e.altKey) return

      if (key === '?') {
        e.preventDefault()
        s.openDialog('shortcuts')
        return
      }
      if (!hasDoc) return

      if (e.code === 'Backslash' || key === '\\') {
        e.preventDefault()
        if (!e.repeat) {
          holding = true
          s.setFlags({ before: true, split: null })
        }
        return
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        if (usesArrows(e.target)) return
        e.preventDefault()
        s.stepDoc(key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (key === 'Escape') {
        if (s.tool !== 'none') {
          e.preventDefault()
          s.setTool('none')
        }
        return
      }
      if (e.shiftKey && key !== '+') return
      const tab = TAB_KEYS[key]
      if (tab) {
        e.preventDefault()
        s.setTab(tab)
        return
      }
      switch (key) {
        case '0':
          s.fitView()
          break
        case '1':
          s.zoomTo(1)
          break
        case '+':
        case '=':
          s.zoomBy(ZOOM_STEP)
          break
        case '-':
          s.zoomBy(1 / ZOOM_STEP)
          break
        case 'c':
          if (s.tool === 'crop') s.setTool('none')
          else s.setTab('crop')
          break
        case 'w':
          s.setTool(s.tool === 'wbpick' ? 'none' : 'wbpick')
          break
        case 'r':
          resetWithUndo()
          break
        case AUTO_TOGGLE_KEY.toLowerCase():
          toggleAuto()
          break
        case 'j':
          s.toggleFlag('clipWarn')
          break
        case 'y':
          s.toggleFlag('split')
          break
        default:
          return
      }
      e.preventDefault()
    }

    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Backslash' || e.key === '\\') release()
    }

    const onPaste = (e: ClipboardEvent): void => {
      const s = editor()
      if (s.dialog || isTyping(e.target)) return
      const files = Array.from(e.clipboardData?.files ?? [])
      if (files.length > 0) {
        e.preventDefault()
        takeFiles(files)
      } else if (s.currentId && s.clipboard) {
        e.preventDefault()
        s.pasteSettings()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', release)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
      window.removeEventListener('paste', onPaste)
    }
  }, [])
}
