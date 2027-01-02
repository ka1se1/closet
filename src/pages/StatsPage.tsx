import { useState, type ReactNode } from 'react'
import { ItemImage } from '../components/ItemImage'
import { ColorDot } from '../components/parts'
import { categoryLabel } from '../lib/labels'
import { categoryShares, colorShares, dormantItems, type Share } from '../lib/stats'
import type { ClosetItem } from '../lib/types'
import { useHref, useStore } from '../store'
import { LogHeader } from './LogPage'

const THRESHOLDS = [30, 90, 180]
const PREVIEW = 5

export function StatsPage() {
  const { items } = useStore().data
  const [threshold, setThreshold] = useState(90)
  const dormant = dormantItems(items, threshold)

  return (
    <div className="log">
      <LogHeader active="stats" />

      <section className="stat">
        <h2>しばらく着ていない服</h2>
        <div className="threshold" role="group" aria-label="期間">
          {THRESHOLDS.map((d) => (
            <button
              key={d}
              type="button"
              className="toggle"
              aria-pressed={d === threshold}
              onClick={() => setThreshold(d)}
            >
              {d}日以上
            </button>
          ))}
        </div>
        <Ranking
          key={threshold}
          empty={`${threshold}日以上着ていない服はありません。`}
          rows={dormant.map(({ item, days, neverWorn }) => ({
            item,
            value: `${days}日`,
            note: neverWorn ? '登録してから一度も着ていません' : null,
          }))}
        />
      </section>

      <section className="stat">
        <h2>カテゴリの偏り</h2>
        <Bars shares={categoryShares(items)} label={categoryLabel} />
      </section>

      <section className="stat">
        <h2>色の偏り</h2>
        <Bars
          shares={colorShares(items)}
          label={(key) => (
            <>
              <ColorDot color={key} />
              {key || '未登録'}
            </>
          )}
        />
        <p className="hint">2色以上の服は、それぞれの色に数えています。</p>
      </section>
    </div>
  )
}

function Ranking({
  rows,
  empty,
}: {
  rows: { item: ClosetItem; value: string; note: string | null }[]
  empty: string
}) {
  const link = useHref()
  const [all, setAll] = useState(false)
  if (rows.length === 0) return <p className="outfit-empty">{empty}</p>
  return (
    <>
      <ol>
        {(all ? rows : rows.slice(0, PREVIEW)).map(({ item, value, note }) => (
          <li key={item.id} className="log-row">
            <a href={link(`/item/${item.id}`)}>
              <span className="log-thumb">
                <ItemImage item={item} />
              </span>
              <span className="log-text">
                <span>{item.name || '名前なし'}</span>
                {note && <small>{note}</small>}
              </span>
              <b className="log-value">{value}</b>
            </a>
          </li>
        ))}
      </ol>
      {rows.length > PREVIEW && !all && (
        <button type="button" className="text-link" onClick={() => setAll(true)}>
          すべて表示（{rows.length}点）
        </button>
      )}
    </>
  )
}

/** 棒は全体に対する割合。数値も必ず並べ、棒の長さだけに頼らない */
function Bars({ shares, label }: { shares: Share[]; label: (key: string) => ReactNode }) {
  if (shares.length === 0) return <p className="outfit-empty">アイテムがまだありません。</p>
  return (
    <ul className="bars">
      {shares.map((s) => (
        <li key={s.key}>
          <p>
            <span className="bar-label">{label(s.key)}</span>
            <span>
              {s.count}点（{Math.round(s.ratio * 100)}%）・着用{s.worn}回
            </span>
          </p>
          <span className="bar" aria-hidden="true">
            <i style={{ width: `${s.ratio * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  )
}
