// 내 프리셋 창: 지금 편집값 저장 · 적용 · 이름 바꾸기 · 지우기 · 파일로 주고받기 + 설정 옮기기 + 이 사진의 편집값 파일
//
// props: { open: boolean; onClose: () => void }   — App 이 editor().dialog === 'presets' 일 때 연다
// 스토어 savePreset · applyPreset · renamePreset · deletePreset · copySettings · pasteSettings · syncTo
// 파일   src/export 의 presetFile · editFile · parseSettingsFile · importPresets · replaceEdit
import { useEffect, useRef, useState } from 'react'
import { sanitizeParams } from '../../core/params'
import { SettingsFileError, baseName, downloadText, editFile, importPresets, parseSettingsFile, pickTextFile, presetFile, replaceEdit, toJson, type PresetEntry, type SettingsFile } from '../../export'
import { editor, mergeSettings, modules, useDoc, useEditor, useImageReady, type SettingsScope, type UserPreset } from '../../state'
import '../../styles/export.css'
import '../../styles/presets.css'
import { t } from '../i18n'
import { Button, Dialog, Icon, Menu } from '../kit'
import { Check, Notice, useNotice, type NoticeData } from './formBits'

const THUMB_EDGE = 112
const NAME_MAX = 40
/** 이보다 큰 파일은 읽지 않는다(바이트) */
const FILE_MAX = 20 * 1024 * 1024
const PRESET_FILE = 'hyeonsangsil-presets.json'
const JSON_ACCEPT = '.json,application/json'

/** 못 읽은 까닭 + 다음 할 일 */
function fileErrorText(err: unknown): string {
  const code = err instanceof SettingsFileError ? err.code : 'notJson'
  switch (code) {
    case 'newer':
      return t('더 새 버전에서 만든 파일이에요. 이 페이지를 새로 고친 뒤 다시 열어 주세요.', 'This file was made by a newer version. Reload this page and open it again.')
    case 'empty':
      return t('쓸 수 있는 프리셋이 없는 파일이에요. 다른 파일을 골라 주세요.', 'This file has no usable presets. Pick another file.')
    case 'unknown':
      return t('현상실에서 만든 파일이 아니에요. 여기서 「파일로 저장」한 .json 을 골라 주세요.', 'This file was not made here. Pick a .json saved with “Save to file”.')
    default:
      return t('파일을 읽지 못했어요. 깨지지 않은 .json 파일인지 확인해 주세요.', 'Could not read the file. Check that it is an intact .json file.')
  }
}

/** 파일 하나 골라 읽기. 못 읽으면 까닭을 알린다 */
function openSettingsFile(tell: (n: NoticeData) => void, onRead: (data: SettingsFile, file: File) => void): void {
  pickTextFile(JSON_ACCEPT, (file) => {
    if (file.size > FILE_MAX) {
      tell({ kind: 'error', text: t('파일이 너무 커요. 현상실에서 저장한 .json 파일을 골라 주세요.', 'The file is too large. Pick a .json file saved here.') })
      return
    }
    void file.text().then(
      (text) => {
        let data: SettingsFile
        try {
          data = parseSettingsFile(text, file.name)
        } catch (err) {
          tell({ kind: 'error', text: `${file.name} — ${fileErrorText(err)}` })
          return
        }
        onRead(data, file)
      },
      () => tell({ kind: 'error', text: `${file.name} — ${fileErrorText(null)}` }),
    )
  })
}

const scopeText = (scope: SettingsScope): string => [t('색 · 톤', 'Tone & color'), scope.geometry ? t('자르기', 'Crop') : '', scope.masks ? t('부분 보정', 'Masks') : ''].filter(Boolean).join(' · ')

/** 지금 사진에 그 프리셋을 넣은 모습 */
function PresetThumb({ preset }: { preset: UserPreset }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const imageRev = useEditor((s) => s.imageRev)
  const ready = useImageReady()
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const s = editor()
    const d = s.current()
    const r = s.getRenderer()
    const c = ref.current
    if (!ready || !d || !r || !r.hasImage() || !c) {
      setDrawn(false)
      return
    }
    try {
      const merged = mergeSettings(d.params, sanitizeParams(preset.params), preset.scope)
      // 이 기기에 없는 LUT 는 없는 것으로
      const params = merged.lut.id && !s.luts.some((l) => l.id === merged.lut.id) ? { ...merged, lut: { ...merged.lut, id: null } } : merged
      const img = r.renderThumb(modules.resolveParams(params, { linearSource: d.linearSource }), THUMB_EDGE)
      c.width = img.width
      c.height = img.height
      c.getContext('2d')?.putImageData(img, 0, 0)
      setDrawn(true)
    } catch (err) {
      console.warn('[프리셋] 미리보기 실패', err)
      setDrawn(false)
    }
  }, [preset, imageRev, ready])
  return (
    <span className="pz-thumb" aria-hidden="true">
      <canvas ref={ref} hidden={!drawn} />
      {!drawn && <Icon name="preset" />}
    </span>
  )
}

function PresetsDialogOpen({ onClose }: { onClose: () => void }) {
  const doc = useDoc()
  const presets = useEditor((s) => s.presets)
  const docs = useEditor((s) => s.docs)
  const selection = useEditor((s) => s.selection)
  const hasClip = useEditor((s) => s.clipboard !== null)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<Required<SettingsScope>>({ geometry: false, masks: false })
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null)
  const [notice, setNotice] = useNotice()
  const hasDoc = doc !== null

  const picked = selection.filter((id) => id !== doc?.id && docs.some((d) => d.id === id))
  const others = docs.filter((d) => d.id !== doc?.id).map((d) => d.id)
  const syncIds = picked.length > 0 ? picked : others
  const syncLabel = picked.length > 0 ? t(`고른 ${picked.length}장에 넣기`, `Apply to ${picked.length} selected`) : t(`다른 사진 ${others.length}장에 넣기`, `Apply to ${others.length} other photo(s)`)

  const undoToast = (text: string): void => {
    editor().toast(text, 'ok', { label: t('되돌리기', 'Undo'), run: () => editor().undo() })
  }

  const save = (): void => {
    const made = editor().savePreset(name, scope)
    if (!made) return
    setName('')
    setNotice({ kind: 'ok', text: t(`「${made.name}」 프리셋을 저장했어요.`, `Saved the “${made.name}” preset.`) })
  }

  const apply = (p: UserPreset): void => {
    editor().applyPreset(p.id)
    undoToast(t(`「${p.name}」 프리셋을 넣었어요.`, `Applied “${p.name}”.`))
    onClose()
  }

  const applyToMany = (p: UserPreset): void => {
    const s = editor()
    s.applyPreset(p.id)
    s.syncTo(syncIds, p.scope)
    onClose()
  }

  const rename = (): void => {
    if (!renaming) return
    if (renaming.text.trim()) editor().renamePreset(renaming.id, renaming.text.slice(0, NAME_MAX))
    setRenaming(null)
  }

  const remove = (p: UserPreset): void => {
    editor().deletePreset(p.id)
    const entry: PresetEntry = { name: p.name, params: p.params, scope: p.scope, createdAt: p.createdAt }
    setNotice({ kind: 'info', text: t(`「${p.name}」 프리셋을 지웠어요.`, `Deleted “${p.name}”.`), action: { label: t('되돌리기', 'Undo'), run: () => void importPresets([entry]) } })
  }

  const exportPresets = (): void => {
    downloadText(toJson(presetFile(presets)), PRESET_FILE)
    setNotice({ kind: 'ok', text: t(`프리셋 ${presets.length}개를 ${PRESET_FILE} 로 저장했어요.`, `Saved ${presets.length} preset(s) to ${PRESET_FILE}.`) })
  }

  const importFile = (): void => {
    openSettingsFile(setNotice, (data, file) => {
      // 편집값 파일은 프리셋 하나로 받는다
      const entries: PresetEntry[] =
        data.kind === 'presets' ? data.presets : [{ name: (baseName(file.name).replace(/\.edit$/i, '') || 'preset').slice(0, NAME_MAX), params: data.params, scope: { geometry: false, masks: false }, createdAt: Date.now() }]
      const added = importPresets(entries)
      setNotice({ kind: 'ok', text: t(`프리셋 ${added.length}개를 불러왔어요.`, `Imported ${added.length} preset(s).`) })
    })
  }

  const saveEdit = (): void => {
    const d = editor().current()
    if (!d) return
    const file = `${baseName(d.name)}.edit.json`
    downloadText(toJson(editFile(d)), file)
    setNotice({ kind: 'ok', text: t(`편집값을 ${file} 로 저장했어요.`, `Saved the edit to ${file}.`) })
  }

  const loadEdit = (): void => {
    openSettingsFile(setNotice, (data, file) => {
      const d = editor().current()
      if (!d) return
      if (data.kind !== 'edit') {
        setNotice({ kind: 'error', text: t(`${file.name} 은(는) 프리셋 묶음이에요. 프리셋 목록 아래의 「파일에서 불러오기」로 열어 주세요.`, `${file.name} is a preset bundle. Open it with “Import from file” under the preset list.`) })
        return
      }
      const changed = replaceEdit(d.id, data.params, data.disabled, { ko: '편집값 불러오기', en: 'Load edit' })
      if (!changed) {
        setNotice({ kind: 'info', text: t('지금 편집값과 같아서 바뀐 것이 없어요.', 'Nothing changed — it matches the current edit.') })
        return
      }
      undoToast(
        data.file && data.file !== d.name
          ? t(`${data.file} 의 편집값을 이 사진에 넣었어요.`, `Applied the edit from ${data.file} to this photo.`)
          : t('편집값을 불러왔어요.', 'Edit loaded.'),
      )
      onClose()
    })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('내 프리셋', 'My presets')}
      footer={
        <>
          {notice && <Notice data={notice} onAction={() => setNotice(null)} />}
          <Button onClick={onClose}>{t('닫기', 'Close')}</Button>
        </>
      }
    >
      <div className="pz">
        <h2 className="pz-title">{t('지금 편집값 저장', 'Save the current edit')}</h2>
        <form
          className="pz-new"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <input className="field" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t('프리셋 이름', 'Preset name')} aria-label={t('프리셋 이름', 'Preset name')} maxLength={NAME_MAX} disabled={!hasDoc} />
          <Button type="submit" disabled={!hasDoc || name.trim() === ''}>
            {t('저장', 'Save')}
          </Button>
        </form>
        <div className="pz-scope">
          <Check checked={scope.geometry} onChange={(geometry) => setScope({ ...scope, geometry })}>
            {t('자르기 · 돌리기도 넣기', 'Include crop & rotation')}
          </Check>
          <Check checked={scope.masks} onChange={(masks) => setScope({ ...scope, masks })}>
            {t('부분 보정도 넣기', 'Include masks')}
          </Check>
        </div>
        <p className="xf-note">{t('꺼 두면 색 · 톤만 넣어요. 저장 · 붙여넣기 · 다른 사진에 넣기에 같이 쓰여요.', 'When off, only tone and color are included. Used for saving, pasting and applying to other photos.')}</p>

        <h2 className="pz-title">{t('프리셋', 'Presets')}</h2>
        {presets.length === 0 ? (
          <p className="xf-note">{t('자주 쓰는 편집값을 저장해 두면 다른 사진에 한 번에 넣을 수 있어요.', 'Save edits you use often and apply them to other photos in one click.')}</p>
        ) : (
          <ul className="pz-list">
            {presets.map((p) => (
              <li key={p.id} className="pz-item">
                {renaming?.id === p.id ? (
                  <form
                    className="pz-rename"
                    onSubmit={(e) => {
                      e.preventDefault()
                      rename()
                    }}
                  >
                    <input
                      className="field"
                      autoFocus
                      value={renaming.text}
                      maxLength={NAME_MAX}
                      aria-label={t(`${p.name} 새 이름`, `New name for ${p.name}`)}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setRenaming({ id: p.id, text: e.currentTarget.value })}
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape') return
                        e.preventDefault()
                        e.stopPropagation()
                        setRenaming(null)
                      }}
                    />
                    <Button type="submit" disabled={renaming.text.trim() === ''}>
                      {t('바꾸기', 'Rename')}
                    </Button>
                    <Button variant="ghost" onClick={() => setRenaming(null)}>
                      {t('취소', 'Cancel')}
                    </Button>
                  </form>
                ) : (
                  <>
                    <button type="button" className="pz-pick" disabled={!hasDoc} aria-label={t(`${p.name} 넣기`, `Apply ${p.name}`)} onClick={() => apply(p)}>
                      <PresetThumb preset={p} />
                      <span className="pz-text">
                        <span className="pz-name">{p.name}</span>
                        <span className="pz-meta">{scopeText(p.scope)}</span>
                      </span>
                    </button>
                    <Menu
                      label={t(`${p.name} 더 보기`, `More for ${p.name}`)}
                      items={[
                        { id: 'rename', label: t('이름 바꾸기', 'Rename'), onSelect: () => setRenaming({ id: p.id, text: p.name }) },
                        ...(syncIds.length > 0 ? [{ id: 'many', label: t(`이 사진과 ${syncLabel}`, `This photo + ${syncLabel}`), icon: 'sync' as const, disabled: !hasDoc, onSelect: () => applyToMany(p) }] : []),
                        'sep',
                        { id: 'delete', label: t('지우기', 'Delete'), icon: 'trash', onSelect: () => remove(p) },
                      ]}
                    />
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="pz-actions">
          <Button size="s" icon="export" disabled={presets.length === 0} onClick={exportPresets}>
            {t('파일로 저장', 'Save to file')}
          </Button>
          <Button size="s" icon="open" onClick={importFile}>
            {t('파일에서 불러오기', 'Import from file')}
          </Button>
        </div>

        <h2 className="pz-title">{t('설정 옮기기', 'Move settings')}</h2>
        <div className="pz-actions">
          <Button
            size="s"
            icon="copy"
            disabled={!hasDoc}
            onClick={() => {
              editor().copySettings()
              onClose()
            }}
          >
            {t('설정 복사', 'Copy settings')}
          </Button>
          <Button
            size="s"
            icon="paste"
            disabled={!hasDoc || !hasClip}
            onClick={() => {
              editor().pasteSettings(scope)
              onClose()
            }}
          >
            {t('붙여넣기', 'Paste')}
          </Button>
          {syncIds.length > 0 && (
            <Button
              size="s"
              icon="sync"
              disabled={!hasDoc}
              onClick={() => {
                editor().syncTo(syncIds, scope)
                onClose()
              }}
            >
              {syncLabel}
            </Button>
          )}
        </div>

        <h2 className="pz-title">{t('이 사진의 편집값', 'This photo’s edit')}</h2>
        <div className="pz-actions">
          <Button size="s" icon="export" disabled={!hasDoc} onClick={saveEdit}>
            {t('파일로 저장', 'Save to file')}
          </Button>
          <Button size="s" icon="open" disabled={!hasDoc} onClick={loadEdit}>
            {t('파일에서 불러오기', 'Load from file')}
          </Button>
        </div>
        <p className="xf-note">{t('편집값만 담은 작은 .json 파일이에요. 사진은 들어 있지 않아요.', 'A small .json file with the edit only. The photo is not included.')}</p>
      </div>
    </Dialog>
  )
}

export function PresetsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <PresetsDialogOpen onClose={onClose} /> : null
}
