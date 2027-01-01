import type { CSSProperties } from 'react'
import { lookOrder } from '../lib/labels'
import type { ItemLook, Outfit } from '../lib/types'
import { useHref, useStore } from '../store'
import { ItemImage } from './ItemImage'

type Part = { id: string; role?: string | null }
type LookItem = ItemLook & { id: string }

/** クローゼットにあるものだけを、アウター → トップス → ボトムス → 靴の順に返す */
function useLook(parts: Part[], shared?: LookItem[]): { items: LookItem[]; missing: number } {
  const own = useStore().data.items
  const items: LookItem[] = shared ?? own
  const found = parts.flatMap(({ id, role }) => {
    const item = items.find((i) => i.id === id)
    return item ? [{ item, order: lookOrder(role || item.category) }] : []
  })
  return {
    items: found.sort((a, b) => a.order - b.order).map((f) => f.item),
    missing: parts.length - found.length,
  }
}

/** 先頭を縦長の大きいマス、残りを右側の2列に並べる。余った1つは横いっぱいに広げる */
function cellStyle(index: number, count: number): CSSProperties {
  const rows = lookRows(count)
  if (index === 0) return count === 1 ? { gridColumn: '1 / -1' } : { gridRow: `1 / span ${rows}` }
  const wide = count <= 3 || (index === count - 1 && count % 2 === 0)
  return wide ? { gridColumn: '2 / 4' } : {}
}

function lookRows(count: number): number {
  return count <= 3 ? Math.max(count - 1, 1) : Math.ceil((count - 1) / 2)
}

/**
 * shared を渡すと、その中から服を探し、詳細へのリンクにせず表示だけにする。
 * 共有された服のほか、移動すると入力が消えるコーデ作成中のプレビューで使う
 */
export function Look({ parts, shared }: { parts: Part[]; shared?: LookItem[] }) {
  const { items, missing } = useLook(parts, shared)
  const link = useHref()
  return (
    <>
      {items.length > 0 && (
        <>
          <div
            className="look"
            style={{ '--look-rows': Math.max(lookRows(items.length), 2) } as CSSProperties}
          >
            {items.map((item, i) => {
              const style = cellStyle(i, items.length)
              const body = (
                <>
                  <ItemImage item={item} />
                  <span className="look-number">{i + 1}</span>
                </>
              )
              return shared ? (
                <div key={item.id} style={style}>
                  {body}
                </div>
              ) : (
                <a
                  key={item.id}
                  href={link(`/item/${item.id}`)}
                  aria-label={item.name || '名前なし'}
                  style={style}
                >
                  {body}
                </a>
              )
            })}
          </div>
          <ol className="look-names">
            {items.map((item, i) => (
              <li key={item.id}>
                <i>{i + 1}</i>
                {item.name || '名前なし'}
              </li>
            ))}
          </ol>
        </>
      )}
      {missing > 0 && <p className="hint">ほか{missing}点は、クローゼットにありません。</p>}
    </>
  )
}

type OutfitProps = { outfit: Pick<Outfit, 'items'>; shared?: LookItem[] }

const toParts = (outfit: OutfitProps['outfit']): Part[] =>
  outfit.items.map((i) => ({ id: i.item_id, role: i.role }))

export function OutfitLook({ outfit, shared }: OutfitProps) {
  return <Look parts={toParts(outfit)} shared={shared} />
}

export function OutfitThumb({ outfit, shared }: OutfitProps) {
  const { items } = useLook(toParts(outfit), shared)
  return (
    <span className="my-outfit-thumb">
      {items.slice(0, 3).map((item) => (
        <ItemImage key={item.id} item={item} />
      ))}
    </span>
  )
}
