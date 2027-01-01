import { colorSearchTerms } from './colors'

type Searchable = {
  name: string | null
  category: string
  colors: string[] | null
  brand_name: string | null
  tags: string[]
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

export function filterItems<T extends Searchable>(
  items: T[],
  opts: { query: string; category: string | null },
): T[] {
  return items.filter(
    (i) => (opts.category === null || i.category === opts.category) && matchesQuery(i, opts.query),
  )
}
