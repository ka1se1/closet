import { useState, type CSSProperties } from 'react'
import { CheckIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { errorMessage } from '../lib/errors'
import { formatDate, formatLongDate } from '../lib/format'
import { lookOrder, recommendationLabel } from '../lib/labels'
import { parsePayload } from '../lib/recommendation'
import type { ClosetItem, Outfit, Recommendation } from '../lib/types'
import { useHref, useStore, useToast } from '../store'

type Part = { id: string; role?: string | null }

export function OutfitsPage() {
  const { outfits, recommendations } = useStore().data
  const [latest, ...earlier] = recommendations
  return (
    <div className="outfits">
      {latest ? (
        <RecommendationCard rec={latest} latest />
      ) : (
        <>
          <header className="closet-header">
            <h1 className="outfit-title">コーデ</h1>
          </header>
          <p className="outfit-empty">まだ提案はありません。</p>
        </>
      )}

      <section>
        <h2 className="section-title">マイコーデ</h2>
        {outfits.length > 0 ? (
          <MyOutfits outfits={outfits} />
        ) : (
          <p className="outfit-empty">保存したコーデはまだありません。</p>
        )}
      </section>

      {earlier.length > 0 && (
        <section>
          <h2 className="section-title">これまでの提案</h2>
          {earlier.map((r) => (
            <RecommendationCard key={r.id} rec={r} />
          ))}
        </section>
      )}
    </div>
  )
}

/** クローゼットにあるものだけを、アウター → トップス → ボトムス → 靴の順に返す */
function useLook(parts: Part[]): { items: ClosetItem[]; missing: number } {
  const { items } = useStore().data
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

function Look({ parts }: { parts: Part[] }) {
  const { items, missing } = useLook(parts)
  const link = useHref()
  return (
    <>
      {items.length > 0 && (
        <>
          <div
            className="look"
            style={{ '--look-rows': Math.max(lookRows(items.length), 2) } as CSSProperties}
          >
            {items.map((item, i) => (
              <a
                key={item.id}
                href={link(`/item/${item.id}`)}
                aria-label={item.name || '名前なし'}
                style={cellStyle(i, items.length)}
              >
                <ItemImage item={item} />
                <span className="look-number">{i + 1}</span>
              </a>
            ))}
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

function RecommendationCard({ rec, latest = false }: { rec: Recommendation; latest?: boolean }) {
  const { setAccepted } = useStore()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const p = parsePayload(rec.payload)
  const Title = latest ? 'h1' : 'h3'

  async function decide(accepted: boolean) {
    if (rec.accepted === accepted) return
    setBusy(true)
    try {
      await setAccepted(rec.id, accepted)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={latest ? 'outfit outfit-latest' : 'outfit'}>
      <header className="closet-header">
        <div>
          <p className="owner">{formatLongDate(rec.created_at)}</p>
          <Title className="outfit-title">{recommendationLabel(rec.type)}</Title>
        </div>
        {(p.score !== null || p.matchRate !== null) && (
          <p className="score">
            {p.matchRate !== null && <span>マッチ度 {p.matchRate}%</span>}
            {p.score !== null && (
              <span>
                <b>{p.score}</b>点
              </span>
            )}
          </p>
        )}
      </header>
      <p className="look-label">
        {rec.type === 'today' ? 'TODAY’S LOOK' : 'LOOK'}
        <span>AIおすすめ</span>
      </p>
      <Look parts={p.itemIds.map((id) => ({ id, role: p.roles.get(id) }))} />
      {(rec.reason || p.reason) && <p className="reason">{rec.reason || p.reason}</p>}
      {p.colorNote && <p className="hint">配色: {p.colorNote}</p>}
      <div className="choice-row">
        <button
          type="button"
          className="button button-outline"
          aria-pressed={rec.accepted === false}
          disabled={busy}
          onClick={() => decide(false)}
        >
          {rec.accepted === false && <CheckIcon />}
          見送り
        </button>
        <button
          type="button"
          className={rec.accepted === false ? 'button button-outline' : 'button button-accent'}
          aria-pressed={rec.accepted === true}
          disabled={busy}
          onClick={() => decide(true)}
        >
          {rec.accepted === true && <CheckIcon />}
          採用
        </button>
      </div>
    </article>
  )
}

/** 一覧は3列の小さな組み写真。選ぶとすぐ下に内容を開く */
function MyOutfits({ outfits }: { outfits: Outfit[] }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = outfits.find((o) => o.id === openId)
  return (
    <>
      <ul className="my-outfits">
        {outfits.map((o) => (
          <li key={o.id}>
            <button
              type="button"
              aria-expanded={o.id === openId}
              onClick={() => setOpenId(o.id === openId ? null : o.id)}
            >
              <OutfitThumb outfit={o} />
              <span className="my-outfit-name">{o.name || '名前のないコーデ'}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && <OutfitDetail outfit={open} />}
    </>
  )
}

const outfitParts = (outfit: Outfit): Part[] =>
  outfit.items.map((i) => ({ id: i.item_id, role: i.role }))

function OutfitThumb({ outfit }: { outfit: Outfit }) {
  const { items } = useLook(outfitParts(outfit))
  return (
    <span className="my-outfit-thumb">
      {items.slice(0, 3).map((item) => (
        <ItemImage key={item.id} item={item} />
      ))}
    </span>
  )
}

function OutfitDetail({ outfit }: { outfit: Outfit }) {
  const meta = [formatDate(outfit.created_at), outfit.scene, outfit.weather].filter(Boolean)
  return (
    <article className="outfit">
      <header className="closet-header">
        <div>
          <p className="owner">{meta.join(' / ')}</p>
          <h3 className="outfit-title">{outfit.name || '名前のないコーデ'}</h3>
        </div>
        {outfit.score !== null && (
          <p className="score">
            <span>
              <b>{outfit.score}</b>点
            </span>
          </p>
        )}
      </header>
      <Look parts={outfitParts(outfit)} />
      {outfit.reason && <p className="reason">{outfit.reason}</p>}
    </article>
  )
}
