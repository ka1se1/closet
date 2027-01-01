import { colorSearchTerms, resolveColor } from './colors'
import { seasonKeys } from './labels'
import type { ClosetItem } from './types'

type Searchable = {
  name: string | null
  category: string
  colors: string[] | null
  brand_name: string | null
  tags: string[]
  season?: string[] | null
  favorite?: boolean | null
}

export type ClosetFilter = {
  query: string
  category: string | null
  /** 表示名（「ネイビー」など）。別名で登録された服も同じ色として扱う */
  color: string | null
  season: string | null
  brand: string | null
  favorite: boolean
  sort: SortKey
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase()

/** 空白区切りは AND。名前・ブランド・タグ・色（日英どちらの呼び名でも）を対象にする */
export function matchesQuery(item: Searchable, query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = [
    item.name ?? '',
    item.brand_name ?? '',
    ...item.tags,
    ...(item.colors ?? []).flatMap(colorSearchTerms),
  ].map(norm)
  return words.every((w) => haystack.some((h) => h.includes(w)))
}

/** 「未設定」だけを選ぶときの値。登録漏れを探すために使う */
export const UNSET = '(unset)'

const hasColor = (item: Searchable, label: string) =>
  (item.colors ?? []).some((c) => resolveColor(c).label === label)

function matchesSeason(item: Searchable, season: string): boolean {
  const keys = seasonKeys(item.season ?? null)
  return season === UNSET ? keys.length === 0 : keys.includes(season)
}

export function filterItems<T extends Searchable>(
  items: T[],
  opts: Pick<ClosetFilter, 'query' | 'category'> & Partial<ClosetFilter>,
): T[] {
  const { category, query, color, season, brand, favorite } = opts
  return items.filter(
    (i) =>
      (category === null || i.category === category) &&
      (!color || hasColor(i, color)) &&
      (!season || matchesSeason(i, season)) &&
      (!brand || (brand === UNSET ? !i.brand_name : i.brand_name === brand)) &&
      (!favorite || i.favorite === true) &&
      matchesQuery(i, query),
  )
}

export const SORTS = [
  ['newest', '新しく追加した順'],
  ['worn-most', '着用回数が多い順'],
  ['worn-least', '着用回数が少ない順'],
  ['stale', '最後に着た日が古い順'],
  ['recent', '最後に着た日が新しい順'],
  ['price-high', '価格が高い順'],
  ['price-low', '価格が安い順'],
  ['name', '名前順'],
] as const satisfies [string, string][]
export type SortKey = (typeof SORTS)[number][0]

type Sortable = Pick<
  ClosetItem,
  'name' | 'created_at' | 'wear_count' | 'last_worn_at' | 'purchase_price'
>

/** 値のないものは、向きによらず最後に置く */
function nullsLast<V>(a: V | null, b: V | null, compare: (a: V, b: V) => number): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null)
  return compare(a, b)
}
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byNumber = (a: number, b: number) => a - b

const COMPARE: Record<SortKey, (a: Sortable, b: Sortable) => number> = {
  newest: (a, b) => nullsLast(a.created_at, b.created_at, (x, y) => byText(y, x)),
  'worn-most': (a, b) => (b.wear_count ?? 0) - (a.wear_count ?? 0),
  'worn-least': (a, b) => (a.wear_count ?? 0) - (b.wear_count ?? 0),
  // 一度も着ていない服は「いちばん長く着ていない」とみなして先頭に置く
  stale: (a, b) => byText(a.last_worn_at ?? '', b.last_worn_at ?? ''),
  recent: (a, b) => nullsLast(a.last_worn_at, b.last_worn_at, (x, y) => byText(y, x)),
  'price-high': (a, b) => nullsLast(a.purchase_price, b.purchase_price, (x, y) => y - x),
  'price-low': (a, b) => nullsLast(a.purchase_price, b.purchase_price, byNumber),
  name: (a, b) => nullsLast(a.name || null, b.name || null, (x, y) => x.localeCompare(y, 'ja')),
}

/** 同順位は元の並びを保つ */
export function sortItems<T extends Sortable>(items: T[], key: SortKey): T[] {
  return [...items].sort(COMPARE[key])
}

export const EMPTY_FILTER: ClosetFilter = {
  query: '',
  category: null,
  color: null,
  season: null,
  brand: null,
  favorite: false,
  sort: 'newest',
}

/** 「絞り込み」の中で効いている条件の数（検索とカテゴリは画面に常に見えているので数えない） */
export function activeFilterCount(f: ClosetFilter): number {
  return [f.color, f.season, f.brand, f.favorite].filter(Boolean).length
}

/** 選択肢は、実際に持っている服にあるものだけにする */
export function filterOptions(items: Searchable[]) {
  const unique = (values: string[]) =>
    [...new Set(values)].sort((a, b) => a.localeCompare(b, 'ja'))
  return {
    colors: unique(items.flatMap((i) => (i.colors ?? []).map((c) => resolveColor(c).label))),
    brands: unique(items.flatMap((i) => i.brand_name ?? [])),
  }
}
