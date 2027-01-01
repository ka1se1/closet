import { useCallback, useState } from 'react'
import { HeartIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { OutfitLook, OutfitThumb } from '../components/Look'
import { ColorDot, SubHeader } from '../components/parts'
import { resolveColor } from '../lib/colors'
import { formatDate, formatLongDate } from '../lib/format'
import { categoryLabel, categoryList, seasonKeys, seasonsLabel } from '../lib/labels'
import type { PartnerCloset, SharedItem } from '../lib/types'
import { groupLogs } from '../lib/wear'
import { useHref, useStore } from '../store'
import { useLoad } from '../useLoad'

const VIEWS = [
  ['items', 'アイテム'],
  ['outfits', 'コーデ'],
  ['logs', '最近の着用'],
] as const

/** 共有相手のクローゼット。見るだけで、変更の操作は置かない */
export function PartnerPage({ userId }: { userId: string }) {
  const { repo } = useStore()
  const link = useHref()
  const { data, error, retry } = useLoad(useCallback(() => repo.loadPartner(userId), [repo, userId]))
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('items')

  return (
    <div className="partner">
      <SubHeader title="パートナーのクローゼット" back={link('/profile')} />
      {error ? (
        <div className="empty">
          <p className="form-error" role="alert">
            {error}
          </p>
          <button type="button" className="button button-outline" onClick={retry}>
            もう一度読み込む
          </button>
        </div>
      ) : data === undefined ? (
        <p className="empty" role="status">
          読み込んでいます…
        </p>
      ) : data === null ? (
        <div className="empty">
          <p>
            このクローゼットは共有されていません。
            <br />
            共有が解除されたか、リンクが正しくない可能性があります。
          </p>
          <a className="button button-outline" href={link('/profile')}>
            共有の設定を見る
          </a>
        </div>
      ) : (
        <>
          <header className="closet-header">
            <h2 className="outfit-title">{data.partner.display_name || 'パートナー'}</h2>
            <p className="total">
              <span>{data.items.length}</span>点
            </p>
          </header>
          <p className="notice read-only">閲覧のみ。ここから変更はできません。</p>
          <div className="segments" role="group" aria-label="表示の切り替え">
            {VIEWS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => setView(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {view === 'items' && <SharedItems items={data.items} />}
          {view === 'outfits' && <SharedOutfits closet={data} />}
          {view === 'logs' && <SharedLogs closet={data} />}
        </>
      )}
    </div>
  )
}

function SharedItems({ items }: { items: SharedItem[] }) {
  const [category, setCategory] = useState<string | null>(null)
  if (items.length === 0) return <p className="empty">まだアイテムがありません。</p>
  const tabs = [
    { key: null, label: 'すべて', count: items.length },
    ...categoryList(items).map((c) => ({
      key: c,
      label: categoryLabel(c),
      count: items.filter((i) => i.category === c).length,
    })),
  ]
  const visible = items.filter((i) => category === null || i.category === category)
  return (
    <>
      <div className="category-tabs" role="group" aria-label="カテゴリ">
        {tabs.map((t) => (
          <button
            key={t.key ?? '(all)'}
            type="button"
            aria-pressed={category === t.key}
            onClick={() => setCategory(t.key)}
          >
            {t.label}
            <sup>{t.count}</sup>
          </button>
        ))}
      </div>
      {visible.length > 0 ? (
        <ul className="grid">
          {visible.map((item) => (
            <SharedCard key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <p className="empty">このカテゴリのアイテムはありません。</p>
      )}
    </>
  )
}

function SharedCard({ item }: { item: SharedItem }) {
  const colors = item.colors ?? []
  const detail = [
    item.size && `サイズ ${item.size}`,
    seasonsLabel(seasonKeys(item.season)),
    item.last_worn_at && `最終 ${formatDate(item.last_worn_at)}`,
  ].filter(Boolean)
  return (
    <li className="card">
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
      {detail.length > 0 && <p className="card-detail">{detail.join(' / ')}</p>}
      {item.favorite && (
        <span className="heart heart-on" role="img" aria-label="お気に入り">
          <HeartIcon filled />
        </span>
      )}
    </li>
  )
}

function SharedOutfits({ closet: { outfits, items } }: { closet: PartnerCloset }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = outfits.find((o) => o.id === openId)
  if (outfits.length === 0) return <p className="empty">保存したコーデはまだありません。</p>
  return (
    <div className="outfits">
      <ul className="my-outfits">
        {outfits.map((o) => (
          <li key={o.id}>
            <button
              type="button"
              aria-expanded={o.id === openId}
              onClick={() => setOpenId(o.id === openId ? null : o.id)}
            >
              <OutfitThumb outfit={o} shared={items} />
              <span className="my-outfit-name">{o.name || '名前のないコーデ'}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <article className="outfit">
          <header className="closet-header">
            <div>
              <p className="owner">
                {[formatDate(open.created_at), open.scene].filter(Boolean).join(' / ')}
              </p>
              <h3 className="outfit-title">{open.name || '名前のないコーデ'}</h3>
            </div>
          </header>
          <OutfitLook outfit={open} shared={items} />
        </article>
      )}
    </div>
  )
}

function SharedLogs({ closet: { wearLogs, items, outfits } }: { closet: PartnerCloset }) {
  const weatherOf = new Map(
    wearLogs.map((l) => [
      l.id,
      [l.weather, l.temp !== null && `${l.temp}℃`].filter(Boolean).join(' '),
    ]),
  )
  const days = groupLogs(wearLogs)
  if (days.length === 0) return <p className="empty">まだ着用の記録がありません。</p>
  return (
    <div className="log">
      {days.map(({ date, entries }) => (
        <section key={date}>
          <h3 className="log-date">{formatLongDate(date)}</h3>
          <ul>
            {entries.map((entry) => {
              const worn = entry.logs.flatMap((l) => items.find((i) => i.id === l.item_id) ?? [])
              const names = worn.map((i) => i.name || '名前なし').join('、')
              const isOutfit = entry.kind === 'outfit'
              const title = isOutfit
                ? outfits.find((o) => o.id === entry.outfitId)?.name || '名前のないコーデ'
                : names || '名前なし'
              const note = [isOutfit && names, weatherOf.get(entry.logs[0].id)].filter(Boolean)
              return (
                <li key={entry.key} className="log-row">
                  <div>
                    <span className="log-thumb">
                      {worn.slice(0, 3).map((i) => (
                        <ItemImage key={i.id} item={i} />
                      ))}
                    </span>
                    <span className="log-text">
                      <span>{title}</span>
                      {note.length > 0 && <small>{note.join(' / ')}</small>}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
