// 「필터」 탭 — 묶음 탭 · 내 사진으로 그린 미리보기 격자 · 세기 · 즐겨찾기 · 최근 쓴 것 · LUT(.cube).
// 미리보기 = 지금 편집값(자동 · 조정 · 자르기 반영) 위에 그 필터를 세기 100 으로 얹은 모습. 마우스를 올리면 큰 화면에 잠깐 보여 준다.
import { useCallback, useEffect, useMemo, useRef, useState, type WheelEvent } from 'react'
import type { Look, LookGroup } from '../../core/types'
import { editor, modules, sliderSpec, useEditor, useImageReady, useParams, useValue } from '../../state'
import '../../styles/looks.css'
import { pickFiles } from '../files'
import { t, tx } from '../i18n'
import { Button, IconButton, Section, Slider, Tabs, type TabItem } from '../kit'
import { GrainRow } from './GrainRow'
import { pushRecent, rememberTab, toggleFav, useLookPrefs } from './lookPrefs'
import { Preview, previewParams, shownDoc, usePreviews, type PreviewQueue, type PreviewSource } from './previews'

type TabId = 'fav' | 'recent' | LookGroup

/** 「없음」 칸의 미리보기 이름 */
const NONE = ''
const PREVIEW_STRENGTH = 100
/** 마우스를 올린 뒤 큰 화면에 보여 주기까지 */
const PEEK_DELAY_MS = 160
/** 칸 사이를 옮겨 갈 때 원래 모습으로 돌아가지 않게 기다리는 시간 */
const PEEK_LEAVE_MS = 90

const isTab = (v: string | null): v is TabId => v === 'fav' || v === 'recent' || modules.LOOK_GROUPS.some((g) => g.id === v)

function Star({ on }: { on: boolean }) {
  return (
    <svg className="look-star-icon" viewBox="0 0 20 20" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z" />
    </svg>
  )
}

// 누르기 전 큰 화면 미리보기. 스토어는 건드리지 않고 렌더러에만 잠깐 넣는다
function usePeek(): { enter: (id: string | null) => void; leave: () => void; end: () => void } {
  const st = useRef<{ show: ReturnType<typeof setTimeout> | null; hide: ReturnType<typeof setTimeout> | null; on: boolean }>({ show: null, hide: null, on: false })

  const clear = (): void => {
    if (st.current.show) clearTimeout(st.current.show)
    if (st.current.hide) clearTimeout(st.current.hide)
    st.current.show = null
    st.current.hide = null
  }

  const end = useCallback((): void => {
    clear()
    if (!st.current.on) return
    st.current.on = false
    const s = editor()
    const r = s.getRenderer()
    if (!r || !r.hasImage() || !shownDoc()) return
    r.setParams(s.resolved())
    r.requestRender()
  }, [])

  const show = (id: string | null): void => {
    const s = editor()
    const d = shownDoc()
    const r = s.getRenderer()
    if (!d || !r || !r.hasImage() || s.tool !== 'none') return
    const p = s.renderParams()
    r.setParams(modules.resolveParams({ ...p, look: { id, strength: p.look.strength } }, { linearSource: d.linearSource }))
    r.requestRender()
    st.current.on = true
  }

  const enter = useCallback((id: string | null): void => {
    clear()
    if (st.current.on) show(id)
    else st.current.show = setTimeout(() => show(id), PEEK_DELAY_MS)
  }, [])

  const leave = useCallback((): void => {
    clear()
    if (st.current.on) st.current.hide = setTimeout(end, PEEK_LEAVE_MS)
  }, [end])

  useEffect(() => end, [end])
  return { enter, leave, end }
}

// 세기 한 줄(0 부터 채운다). 끄는 동안 값만, 놓으면 기록
function Amount({ path, disabled }: { path: 'look.strength' | 'lut.strength'; disabled?: boolean }) {
  const spec = sliderSpec(path)
  const value = useValue<number>(path)
  const label = t('세기', 'Amount')
  return (
    <Slider
      label={label}
      value={value}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      def={spec.def}
      origin={0}
      disabled={disabled}
      onChange={(v) => editor().setValue(path, v)}
      onCommit={() => editor().commit(path === 'lut.strength' ? t('LUT 세기', 'LUT amount') : t('필터 세기', 'Look amount'))}
    />
  )
}

interface TileProps {
  queue: PreviewQueue
  /** null = 없음 */
  look: Look | null
  on: boolean
  fav: boolean
  disabled: boolean
  onPick: () => void
  onEnter: () => void
  onLeave: () => void
}

function Tile({ queue, look, on, fav, disabled, onPick, onEnter, onLeave }: TileProps) {
  const name = look ? tx(look.name) : t('없음', 'None')
  return (
    <div className="look-tile" data-on={on || undefined}>
      <button
        type="button"
        className="look-pick"
        aria-pressed={on}
        disabled={disabled}
        title={look?.desc ? tx(look.desc) : undefined}
        onClick={onPick}
        onPointerEnter={(e) => e.pointerType === 'mouse' && onEnter()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && onLeave()}
      >
        <span className="look-view">
          <Preview queue={queue} id={look ? look.id : NONE} />
        </span>
        <span className="look-name">{name}</span>
      </button>
      {look && (
        <button
          type="button"
          className="look-star"
          aria-pressed={fav}
          aria-label={fav ? t(`${name} 즐겨찾기 빼기`, `Remove ${name} from favorites`) : t(`${name} 즐겨찾기`, `Add ${name} to favorites`)}
          onClick={() => toggleFav(look.id)}
        >
          <Star on={fav} />
        </button>
      )}
    </div>
  )
}

function LutSection() {
  const luts = useEditor((s) => s.luts)
  const hasDoc = useEditor((s) => s.currentId !== null)
  const lutId = useValue<string | null>('lut.id')
  const active = luts.find((l) => l.id === lutId) ?? null

  const pick = (id: string, name: string): void => {
    if (active?.id === id) editor().setValue('lut.id', null, { commit: true, label: t('LUT 끄기', 'LUT off') })
    else editor().setValue('lut.id', id, { commit: true, label: name })
  }
  const remove = (id: string): void => {
    if (lutId === id) editor().setValue('lut.id', null, { commit: true, label: t('LUT 지우기', 'Remove LUT') })
    editor().removeLut(id)
  }

  return (
    <Section id="looks-lut" title={t('LUT 파일', 'LUT files')} changed={active !== null} onReset={() => editor().setValue('lut.id', null, { commit: true, label: t('LUT 끄기', 'LUT off') })}>
      {luts.length > 0 && (
        <ul className="panel-list look-luts">
          {luts.map((l) => (
            <li key={l.id} className="panel-list-item" data-current={active?.id === l.id || undefined}>
              <button type="button" className="panel-list-pick" aria-pressed={active?.id === l.id} disabled={!hasDoc} onClick={() => pick(l.id, l.name)}>
                {l.name}
              </button>
              <IconButton icon="trash" size="s" label={t(`${l.name} 지우기`, `Remove ${l.name}`)} onClick={() => remove(l.id)} />
            </li>
          ))}
        </ul>
      )}
      {active && <Amount path="lut.strength" />}
      <Button size="s" icon="plus" block onClick={() => pickFiles({ accept: '.cube' })}>
        {t('.cube 불러오기', 'Import .cube')}
      </Button>
    </Section>
  )
}

export function LooksPanel() {
  const ready = useImageReady()
  const params = useParams()
  // 없어진 필터 이름은 없음으로
  const lookId = modules.getLook(params.look.id)?.id ?? null
  const prefs = useLookPrefs()
  const imageRev = useEditor((s) => s.imageRev)
  const luts = useEditor((s) => s.luts)
  const docId = useEditor((s) => s.currentId)
  const disabledPaths = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.disabled)
  const linearSource = useEditor((s) => s.docs.find((d) => d.id === s.currentId)?.linearSource)
  const peek = usePeek()
  const groupsRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  const [tab, setTab] = useState<TabId>(() => {
    const cur = modules.getLook(lookId)
    const saved = isTab(prefs.tab) ? prefs.tab : null
    if (!cur) return saved ?? 'basic'
    const inSaved = saved === 'fav' ? prefs.fav.includes(cur.id) : saved === 'recent' ? prefs.recent.includes(cur.id) : saved === cur.group
    return inSaved && saved ? saved : cur.group
  })

  // 최근 탭은 열 때의 차례로 둔다(누를 때마다 칸이 자리를 바꾸지 않게)
  const recentAtOpen = useMemo(() => prefs.recent, [tab])
  const looks = useMemo<Look[]>(() => {
    if (tab === 'fav') return modules.LOOKS.filter((l) => prefs.fav.includes(l.id))
    if (tab === 'recent') return recentAtOpen.map((id) => modules.getLook(id)).filter((l): l is Look => l !== undefined)
    return modules.LOOKS.filter((l) => l.group === tab)
  }, [tab, prefs.fav, recentAtOpen])

  const tabs: TabItem<TabId>[] = [
    { id: 'fav', label: t('즐겨찾기', 'Favorites') },
    { id: 'recent', label: t('최근', 'Recent') },
    ...modules.LOOK_GROUPS.map((g) => ({ id: g.id as TabId, label: tx(g.name) })),
  ]

  // 필터(look)를 뺀 편집값이 바뀔 때만 다시 그린다 — 세기를 끄는 동안은 그대로
  const { profile, wb, light, presence, curve, hsl, grading, mono, detail, effects, geometry, masks, lut } = params
  const source = useCallback<PreviewSource>(
    (id) => {
      const d = shownDoc()
      if (!d) return null
      return modules.resolveParams(previewParams(d, { ...d.params, look: { id: id === NONE ? null : id, strength: PREVIEW_STRENGTH } }), { linearSource: d.linearSource })
    },
    [docId, ready, imageRev, luts, disabledPaths, linearSource, profile, wb, light, presence, curve, hsl, grading, mono, detail, effects, geometry, masks, lut],
  )
  const queue = usePreviews(ready ? source : null, docId)

  // 탭을 바꾸면 고른 탭 · 고른 필터가 보이게(가로로 넘기는 줄일 때)
  useEffect(() => {
    const center = (box: HTMLElement | null, sel: string): void => {
      const el = box?.querySelector<HTMLElement>(sel)
      if (!box || !el || box.scrollWidth <= box.clientWidth) return
      const b = box.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      box.scrollLeft += r.left - b.left - (b.width - r.width) / 2
    }
    center(groupsRef.current, '[aria-selected="true"]')
    if (gridRef.current) gridRef.current.scrollLeft = 0
    center(gridRef.current, '[data-on]')
  }, [tab])

  const changeTab = (id: TabId): void => {
    setTab(id)
    rememberTab(id)
  }

  const pick = (look: Look | null): void => {
    peek.end()
    const next = look && look.id === lookId ? null : look
    editor().setLook(next ? next.id : null, undefined, { label: next ? tx(next.name) : t('필터 없음', 'No look') })
    if (next) pushRecent(next.id)
  }

  // 필터가 넣는 그레인(세기 반영) — 아래 슬라이더는 그 위에 더하는 값
  const lookGrain = Math.round(((modules.getLook(lookId)?.patch.effects?.grain ?? 0) * params.look.strength) / 100)

  // 세로 휠로 탭 줄 넘기기
  const onGroupsWheel = (e: WheelEvent<HTMLDivElement>): void => {
    const box = e.currentTarget
    if (box.scrollWidth > box.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) box.scrollLeft += e.deltaY
  }

  return (
    <div className="looks">
      <div className="looks-head">
        <div className="looks-groups" ref={groupsRef} onWheel={onGroupsWheel}>
          <Tabs items={tabs} value={tab} onChange={changeTab} label={t('필터 묶음', 'Look groups')} variant="pill" />
        </div>
        <Amount path="look.strength" disabled={!lookId} />
      </div>
      <div className="look-grid" ref={gridRef} role="group" aria-label={t('필터', 'Looks')}>
        <Tile queue={queue} look={null} on={lookId === null} fav={false} disabled={!ready} onPick={() => pick(null)} onEnter={() => peek.enter(null)} onLeave={peek.leave} />
        {looks.map((l) => (
          <Tile key={l.id} queue={queue} look={l} on={lookId === l.id} fav={prefs.fav.includes(l.id)} disabled={!ready} onPick={() => pick(l)} onEnter={() => peek.enter(l.id)} onLeave={peek.leave} />
        ))}
      </div>
      {looks.length === 0 && <p className="panel-hint looks-empty">{tab === 'fav' ? t('별을 누른 필터가 여기 모여요.', 'Starred looks show up here.') : t('쓴 필터가 여기 남아요.', 'Looks you use show up here.')}</p>}
      <LutSection />
      <GrainRow note={lookGrain > 0 ? t(`필터에 든 그레인 ${lookGrain} 위에 더해요.`, `Added on top of the look's grain (${lookGrain}).`) : null} />
    </div>
  )
}
