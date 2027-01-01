import { useState } from 'react'
import { CloseIcon, SearchIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { ColorDot, FavoriteButton, Field } from '../components/parts'
import { resolveColor } from '../lib/colors'
import {
  activeFilterCount,
  EMPTY_FILTER,
  filterItems,
  filterOptions,
  sortItems,
  SORTS,
  UNSET,
  type ClosetFilter,
  type SortKey,
} from '../lib/filter'
import { categoryLabel, categoryList, SEASONS } from '../lib/labels'
import type { ClosetItem } from '../lib/types'
import { useHref, useStore } from '../store'

export function ClosetPage({
  filter,
  setFilter,
}: {
  filter: ClosetFilter
  setFilter: (f: ClosetFilter) => void
}) {
  const { data } = useStore()
  const link = useHref()
  const { items, profile } = data
  const visible = sortItems(filterItems(items, filter), filter.sort)

  const tabs: { key: string | null; label: string; count: number }[] = [
    { key: null, label: 'すべて', count: items.length },
    ...categoryList(items).map((c) => ({
      key: c,
      label: categoryLabel(c),
      count: items.filter((i) => i.category === c).length,
    })),
  ]

  return (
    <>
      <header className="closet-header">
        <div>
          {profile.display_name && <p className="owner">{profile.display_name}</p>}
          <h1 className="wordmark">CLOSET</h1>
        </div>
        <p className="total">
          <span>{items.length}</span>点
        </p>
      </header>

      <div className="search" role="search">
        <SearchIcon />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          aria-label="クローゼットを検索"
          placeholder="名前・色・ブランドで探す"
          value={filter.query}
          onChange={(e) => setFilter({ ...filter, query: e.target.value })}
        />
        {filter.query && (
          <button
            type="button"
            className="icon-button"
            aria-label="検索を消す"
            onClick={() => setFilter({ ...filter, query: '' })}
          >
            <CloseIcon />
          </button>
        )}
      </div>

      <div className="category-tabs" role="group" aria-label="カテゴリ">
        {tabs.map((t) => (
          <button
            key={t.key ?? '(all)'}
            type="button"
            aria-pressed={filter.category === t.key}
            onClick={() => setFilter({ ...filter, category: t.key })}
          >
            {t.label}
            <sup>{t.count}</sup>
          </button>
        ))}
      </div>

      {items.length > 0 && (
        <FilterBar filter={filter} setFilter={setFilter} count={visible.length} />
      )}

      {visible.length > 0 ? (
        <ul className="grid">
          {visible.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </ul>
      ) : items.length === 0 ? (
        <div className="empty">
          <p>まだアイテムがありません。最初の1着を登録しましょう。</p>
          <a className="button" href={link('/new')}>
            アイテムを追加
          </a>
        </div>
      ) : (
        <div className="empty">
          <p>条件に合うアイテムがありません。</p>
          <button
            type="button"
            className="button button-outline"
            onClick={() => setFilter({ ...EMPTY_FILTER, sort: filter.sort })}
          >
            条件をリセット
          </button>
        </div>
      )}
    </>
  )
}

function FilterBar({
  filter,
  setFilter,
  count,
}: {
  filter: ClosetFilter
  setFilter: (f: ClosetFilter) => void
  count: number
}) {
  const { items } = useStore().data
  const active = activeFilterCount(filter)
  // 絞り込んだまま詳細から戻ったときは、開いた状態で条件を見せる
  const [open, setOpen] = useState(active > 0)
  const { colors, brands } = filterOptions(items)
  const same = (values: string[]) => values.map((v): [string, string] => [v, v])

  const select = (key: 'color' | 'season' | 'brand', options: [string, string][]) => (
    <select
      value={filter[key] ?? ''}
      onChange={(e) => setFilter({ ...filter, [key]: e.target.value || null })}
    >
      <option value="">すべて</option>
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  )

  return (
    <div className="filter">
      <div className="filter-bar">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          絞り込み{active > 0 && <b>{active}</b>}
        </button>
        <span className="hint" role="status">
          {count}点
        </span>
        <select
          aria-label="並べ替え"
          value={filter.sort}
          onChange={(e) => setFilter({ ...filter, sort: e.target.value as SortKey })}
        >
          {SORTS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {open && (
        <div className="filter-panel">
          <div className="two-col">
            <Field label="色">{select('color', same(colors))}</Field>
            <Field label="季節">{select('season', [...SEASONS, [UNSET, '未設定']])}</Field>
          </div>
          <div className="two-col">
            <Field label="ブランド">
              {select('brand', [...same(brands), [UNSET, '未設定']])}
            </Field>
            <div className="field">
              <span className="field-label">お気に入り</span>
              <button
                type="button"
                className="toggle"
                aria-pressed={filter.favorite}
                onClick={() => setFilter({ ...filter, favorite: !filter.favorite })}
              >
                お気に入りだけ
              </button>
            </div>
          </div>
          {active > 0 && (
            <button
              type="button"
              className="text-link"
              onClick={() =>
                setFilter({
                  ...EMPTY_FILTER,
                  query: filter.query,
                  category: filter.category,
                  sort: filter.sort,
                })
              }
            >
              絞り込みを解除
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ItemCard({ item }: { item: ClosetItem }) {
  const link = useHref()
  const colors = item.colors ?? []
  return (
    <li className="card">
      <a href={link(`/item/${item.id}`)}>
        <ItemImage item={item} />
        <p className="card-name">{item.name || '名前なし'}</p>
        <p className="card-meta">
          <span>{categoryLabel(item.category)}</span>
          <span className="card-colors">
            {colors.slice(0, 2).map((c) => (
              <ColorDot key={c} color={c} />
            ))}
            <span>{colors.map((c) => resolveColor(c).label).join('・')}</span>
          </span>
          <span className="card-wear">{item.wear_count ?? 0}回</span>
        </p>
      </a>
      <FavoriteButton item={item} />
    </li>
  )
}
