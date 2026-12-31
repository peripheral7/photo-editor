import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/kit.css'
import './styles/app.css'
import './styles/panels.css'
import { editor, flushSaves, useEditor } from './state'
import { App } from './ui/App'
import { registerServiceWorker, watchInstall } from './ui/install'

watchInstall()
registerServiceWorker()

// 편집 저장은 조금 미뤄 한다 → 화면이 사라질 때 남은 것을 쓴다(휴대폰은 pagehide 없이 hidden 만 올 때가 있다)
window.addEventListener('pagehide', flushSaves)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSaves()
})

// 시험용(개발 빌드에서만): window.__editor.getState()
if (import.meta.env.DEV) {
  const w = window as unknown as { __editor?: typeof useEditor; __ed?: typeof editor }
  w.__editor = useEditor
  w.__ed = editor
}

const root = document.getElementById('root')
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
