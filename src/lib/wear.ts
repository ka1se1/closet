import type { ClosetItem, Outfit, WearCounter, WearLog } from './types'

export type WearBase = { count: number; last: string | null }

/**
 * DB のトリガー（0003 の refresh_item_wear）と同じ数え方。
 * 着用回数 = ログ以前の回数 + ログの件数、最終着用 = 両者の新しいほう
 */
export function recount(id: string, base: WearBase, logs: WearLog[]): WearCounter {
  const own = logs.filter((l) => l.item_id === id)
  // YYYY-MM-DD どうしなので、文字列の比較で足りる
  const last = own.reduce<string | null>(
    (max, l) => (max === null || l.worn_on > max ? l.worn_on : max),
    base.last,
  )
  return { id, wear_count: base.count + own.length, last_worn_at: last }
}

/** 新しい日付が先。同じ日の中では、あとから記録したものが先 */
export function compareLogs(a: WearLog, b: WearLog): number {
  return (
    b.worn_on.localeCompare(a.worn_on) || (b.created_at ?? '').localeCompare(a.created_at ?? '')
  )
}

/** 取得済みのログに、記録後に返ってきたログを重ねる（同じIDは置き換え） */
export function mergeLogs(current: WearLog[], incoming: WearLog[]): WearLog[] {
  const ids = new Set(incoming.map((l) => l.id))
  return [...incoming, ...current.filter((l) => !ids.has(l.id))].sort(compareLogs)
}

export function applyCounters(items: ClosetItem[], counters: WearCounter[]): ClosetItem[] {
  const byId = new Map(counters.map((c) => [c.id, c]))
  return items.map((i) => ({ ...i, ...byId.get(i.id) }))
}

export type WearEntry =
  | { kind: 'item'; key: string; logs: WearLog[] }
  | { kind: 'outfit'; key: string; outfitId: string; logs: WearLog[] }
  /** 0003 以前の、どの服か分からない記録 */
  | { kind: 'unknown'; key: string; logs: WearLog[] }

export type WearDay = { date: string; entries: WearEntry[] }

/** 履歴の表示用に、日付ごと・コーデごとにまとめる */
export function groupLogs(logs: WearLog[]): WearDay[] {
  const days = new Map<string, WearEntry[]>()
  for (const log of [...logs].sort(compareLogs)) {
    const entries = days.get(log.worn_on) ?? []
    days.set(log.worn_on, entries)
    if (!log.item_id) {
      entries.push({ kind: 'unknown', key: log.id, logs: [log] })
    } else if (log.outfit_id) {
      const same = entries.find((e) => e.kind === 'outfit' && e.outfitId === log.outfit_id)
      if (same) same.logs.push(log)
      else entries.push({ kind: 'outfit', key: log.id, outfitId: log.outfit_id, logs: [log] })
    } else {
      entries.push({ kind: 'item', key: log.id, logs: [log] })
    }
  }
  return [...days].map(([date, entries]) => ({ date, entries }))
}

/** その日にコーデを着たかどうか。ほかの記録で先に数えた服も「着た」に含める */
export function outfitWear(outfit: Outfit, logs: WearLog[], date: string) {
  const today = logs.filter((l) => l.worn_on === date)
  const worn = new Set(today.map((l) => l.item_id))
  return {
    /** 全部の服が記録済みで、これ以上記録するものがない */
    complete: outfit.items.length > 0 && outfit.items.every((i) => worn.has(i.item_id)),
    /** このコーデとして記録した分。取り消すときに消すのはこれだけ */
    own: today.filter((l) => l.outfit_id === outfit.id),
  }
}
