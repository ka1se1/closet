import { useLayoutEffect, useState } from 'react'
import { EMPTY_FILTER, type ClosetFilter } from '../lib/filter'
import { formatDateTime } from '../lib/format'
import { OFFLINE_MESSAGE } from '../lib/offline'
import { savedScroll, setScroller, setScrollTop, type Route } from '../lib/router'
import { BulkAddPage } from '../pages/BulkAddPage'
import { ClosetPage } from '../pages/ClosetPage'
import { InviteAcceptPage } from '../pages/InvitePages'
import { ItemFormPage } from '../pages/ItemFormPage'
import { ItemPage } from '../pages/ItemPage'
import { LogPage } from '../pages/LogPage'
import { OutfitFormPage } from '../pages/OutfitFormPage'
import { OutfitsPage } from '../pages/OutfitsPage'
import { PartnerPage } from '../pages/PartnerPage'
import { ProfilePage } from '../pages/ProfilePage'
import { StatsPage } from '../pages/StatsPage'
import { SuggestPage } from '../pages/SuggestPage'
import { useHref, useStore, useToast } from '../store'
import { GarmentDefs } from './Garment'
import { CalendarIcon, HangerIcon, OutfitIcon, PersonIcon, PlusIcon } from './icons'

export function Shell({
  route,
  hash,
  onLogout,
}: {
  route: Route
  hash: string
  onLogout: () => void
}) {
  const { repo, offline } = useStore()
  const link = useHref()
  const toast = useToast()
  // 詳細から戻っても、検索とカテゴリの選択を保つ
  const [filter, setFilter] = useState<ClosetFilter>(EMPTY_FILTER)

  useLayoutEffect(() => {
    const isList = ['closet', 'outfits', 'log', 'stats'].includes(route.page)
    setScrollTop(isList ? savedScroll(hash) : 0)
  }, [hash, route.page])

  const tab = (path: string, active: boolean) => ({
    href: link(path),
    className: active ? 'tab tab-active' : 'tab',
    'aria-current': active ? ('page' as const) : undefined,
  })

  return (
    <div className="shell">
      <GarmentDefs />
      {offline && (
        <p className="offline-bar" role="status">
          {offline.disconnected ? 'オフラインです。' : '最新のデータを読み込めません。'}
          {formatDateTime(offline.savedAt)} 時点のデータを、見るだけで表示しています。
        </p>
      )}
      <div className="scroller" ref={setScroller}>
        {repo.demo && (
          <p className="demo-bar">
            <span>
              デモ表示中。数値は仮のものです。着用の記録・コーデ・共有は試せますが、再読み込みで元に戻ります。
            </span>
            <a href="#/login">ログインへ</a>
          </p>
        )}
        <main className="content">
          <CurrentPage route={route} filter={filter} setFilter={setFilter} onLogout={onLogout} />
        </main>
      </div>
      <nav className="tabbar" aria-label="メイン">
        <div className="tabbar-inner">
          <a {...tab('/', ['closet', 'item', 'edit'].includes(route.page))}>
            <HangerIcon />
            クローゼット
          </a>
          <a
            {...tab(
              '/outfits',
              ['outfits', 'suggest', 'outfit-new', 'outfit-edit'].includes(route.page),
            )}
          >
            <OutfitIcon />
            コーデ
          </a>
          <a
            {...tab('/new', route.page === 'new' || route.page === 'bulk')}
            aria-label="アイテムを追加"
            aria-disabled={offline ? true : undefined}
            onClick={(e) => {
              if (!offline) return
              e.preventDefault()
              toast(OFFLINE_MESSAGE)
            }}
          >
            <span className="tab-add">
              <PlusIcon />
            </span>
          </a>
          <a {...tab('/log', route.page === 'log' || route.page === 'stats')}>
            <CalendarIcon />
            記録
          </a>
          <a {...tab('/profile', ['profile', 'partner', 'invite'].includes(route.page))}>
            <PersonIcon />
            プロフィール
          </a>
        </div>
      </nav>
    </div>
  )
}

function CurrentPage({
  route,
  filter,
  setFilter,
  onLogout,
}: {
  route: Route
  filter: ClosetFilter
  setFilter: (f: ClosetFilter) => void
  onLogout: () => void
}) {
  const { data } = useStore()

  switch (route.page) {
    case 'closet':
    case 'login':
      return <ClosetPage filter={filter} setFilter={setFilter} />
    case 'outfits':
      return <OutfitsPage />
    case 'suggest':
      return <SuggestPage />
    case 'outfit-new':
      return <OutfitFormPage key="new" outfit={null} />
    case 'outfit-edit':
      return <OutfitEdit key={route.id} id={route.id} />
    case 'log':
      return <LogPage />
    case 'stats':
      return <StatsPage />
    case 'profile':
      return <ProfilePage onLogout={onLogout} />
    case 'partner':
      return <PartnerPage key={route.id} userId={route.id} />
    case 'invite':
      return <InviteAcceptPage key={route.code} code={route.code} />
    case 'new':
      return <ItemFormPage key="new" item={null} />
    case 'bulk':
      return <BulkAddPage />
    case 'edit':
      return <ItemEdit key={route.id} id={route.id} />
    case 'item': {
      const item = data.items.find((i) => i.id === route.id)
      if (!item) break
      return <ItemPage key={item.id} item={item} />
    }
  }
  return <NotFound />
}

/**
 * 最初に見つかったものを持ち続ける。編集中に一覧を読み直しても、比べる元が新しい値に
 * 替わったり（ほかの端末の変更を、古い値で上書きしてしまう）、消えた行のフォームが
 * 入力ごと閉じたりしないようにするため
 */
function useFirstFound<T>(found: T | undefined): T | undefined {
  const [first, setFirst] = useState(found)
  if (!first && found) setFirst(found)
  return first ?? found
}

function ItemEdit({ id }: { id: string }) {
  const item = useFirstFound(useStore().data.items.find((i) => i.id === id))
  return item ? <ItemFormPage item={item} /> : <NotFound />
}

function OutfitEdit({ id }: { id: string }) {
  const outfit = useFirstFound(useStore().data.outfits.find((o) => o.id === id))
  return outfit ? <OutfitFormPage outfit={outfit} /> : <NotFound />
}

function NotFound() {
  const link = useHref()
  return (
    <div className="empty">
      <p>ページが見つかりませんでした。</p>
      <a className="button button-outline" href={link('/')}>
        クローゼットへ戻る
      </a>
    </div>
  )
}
