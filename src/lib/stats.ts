import { resolveColor } from './colors'
import { costPerWear, daysSince } from './format'
import type { ClosetItem } from './types'

export type Dormant = {
  item: ClosetItem
  /** 最後に着てからの日数。未着用なら登録からの日数 */
  days: number
  neverWorn: boolean
}

/** threshold 日以上着ていない服を、長い順に返す。登録したばかりの未着用は含めない */
export function dormantItems(items: ClosetItem[], threshold: number, now = new Date()): Dormant[] {
  return items
    .flatMap((item) => {
      // 回数だけあって日付がない服は、いつ着たか分からないので判定しない
      const neverWorn = !item.last_worn_at && !item.wear_count
      const days = daysSince(neverWorn ? item.created_at : item.last_worn_at, now)
      return days !== null && days >= threshold ? [{ item, days, neverWorn }] : []
    })
    .sort((a, b) => b.days - a.days)
}

export function costRanking(items: ClosetItem[]) {
  const ranked: { item: ClosetItem; cost: number }[] = []
  let noPrice = 0
  let notWorn = 0
  for (const item of items) {
    const cost = costPerWear(item.purchase_price, item.wear_count)
    if (cost !== null) ranked.push({ item, cost })
    else if (item.purchase_price === null) noPrice++
    else notWorn++
  }
  return { ranked: ranked.sort((a, b) => b.cost - a.cost), noPrice, notWorn }
}

export type Share = { key: string; count: number; ratio: number; worn: number }

/** 多い順。1着が複数のキーを持つ（2色の服など）ときはそれぞれに数えるので、合計は100%を超えうる */
function shares(items: ClosetItem[], keysOf: (i: ClosetItem) => string[]): Share[] {
  const groups = new Map<string, { count: number; worn: number }>()
  for (const item of items) {
    for (const key of new Set(keysOf(item))) {
      const g = groups.get(key) ?? { count: 0, worn: 0 }
      groups.set(key, { count: g.count + 1, worn: g.worn + (item.wear_count ?? 0) })
    }
  }
  return [...groups]
    .map(([key, g]) => ({ key, ...g, ratio: g.count / items.length }))
    .sort((a, b) => b.count - a.count)
}

export const categoryShares = (items: ClosetItem[]) => shares(items, (i) => [i.category])

/** 色が未登録の服は空文字のキーにまとめる */
export const colorShares = (items: ClosetItem[]) =>
  shares(items, (i) => (i.colors?.length ? i.colors.map((c) => resolveColor(c).label) : ['']))
