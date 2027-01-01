import { useLayoutEffect, useState } from 'react'
import { EMPTY_FILTER, type ClosetFilter } from '../lib/filter'
import { savedScroll, type Route } from '../lib/router'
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
import { useHref, useStore } from '../store'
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
  const { repo } = useStore()
  const link = useHref()
  // 詳細から戻っても、検索とカテゴリの選択を保つ
  const [filter, setFilter] = useState<ClosetFilter>(EMPTY_FILTER)

  useLayoutEffect(() => {
    const isList = ['closet', 'outfits', 'log', 'stats'].includes(route.page)
    window.scrollTo(0, isList ? savedScroll(hash) : 0)
  }, [hash, route.page])

  const tab = (path: string, active: boolean) => ({
    href: link(path),
    className: active ? 'tab tab-active' : 'tab',
    'aria-current': active ? ('page' as const) : undefined,
  })

  return (
    <div className="shell">
      <GarmentDefs />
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
          <a {...tab('/new', route.page === 'new')} aria-label="アイテムを追加">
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
  const link = useHref()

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
    case 'outfit-edit': {
      const outfit = data.outfits.find((o) => o.id === route.id)
      if (!outfit) break
      return <OutfitFormPage key={outfit.id} outfit={outfit} />
    }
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
    case 'item':
    case 'edit': {
      const item = data.items.find((i) => i.id === route.id)
      if (!item) break
      return route.page === 'item' ? (
        <ItemPage key={item.id} item={item} />
      ) : (
        <ItemFormPage key={item.id} item={item} />
      )
    }
  }
  return (
    <div className="empty">
      <p>ページが見つかりませんでした。</p>
      <a className="button button-outline" href={link('/')}>
        クローゼットへ戻る
      </a>
    </div>
  )
}
