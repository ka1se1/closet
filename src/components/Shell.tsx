import { useLayoutEffect, useState } from 'react'
import { savedScroll, type Route } from '../lib/router'
import { ClosetPage, type ClosetFilter } from '../pages/ClosetPage'
import { ItemFormPage } from '../pages/ItemFormPage'
import { ItemPage } from '../pages/ItemPage'
import { OutfitsPage } from '../pages/OutfitsPage'
import { ProfilePage } from '../pages/ProfilePage'
import { useHref, useStore } from '../store'
import { GarmentDefs } from './Garment'
import { HangerIcon, OutfitIcon, PersonIcon, PlusIcon } from './icons'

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
  const [filter, setFilter] = useState<ClosetFilter>({ query: '', category: null })

  useLayoutEffect(() => {
    const isList = route.page === 'closet' || route.page === 'outfits'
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
          <span>デモ表示中（保存不可）。着用回数・価格・スコアなどの数値は仮のものです。</span>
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
          <a {...tab('/outfits', route.page === 'outfits')}>
            <OutfitIcon />
            コーデ
          </a>
          <a {...tab('/new', route.page === 'new')} aria-label="アイテムを追加">
            <span className="tab-add">
              <PlusIcon />
            </span>
          </a>
          <a {...tab('/profile', route.page === 'profile')}>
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
    case 'profile':
      return <ProfilePage onLogout={onLogout} />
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
