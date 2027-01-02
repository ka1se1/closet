import { useState, type ReactNode } from 'react'
import { BackIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { ColorDot, ConfirmDialog, EditLink, FavoriteButton, WearAction } from '../components/parts'
import { resolveColor } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import {
  costPerWear,
  dateKey,
  formatDate,
  formatPrice,
  formatTempRange,
  safeHttpUrl,
  weekday,
} from '../lib/format'
import { categoryLabel, formalityLabel, seasonsLabel } from '../lib/labels'
import { replaceRoute } from '../lib/router'
import type { ClosetItem } from '../lib/types'
import { useHref, useStore } from '../store'

export function ItemPage({ item }: { item: ClosetItem }) {
  const { data, offline, deleteItem, logWear, deleteWear } = useStore()
  const todayLog = data.wearLogs.find((l) => l.item_id === item.id && l.worn_on === dateKey())
  const link = useHref()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const url = safeHttpUrl(item.original_url)
  const seasons = seasonsLabel(item.season ?? [])
  // 未入力の項目は行ごと省く
  const specs: [string, ReactNode][] = [
    ['サイズ', item.size],
    ['素材', item.material],
    ['柄', item.pattern],
    ['フォーマル度', item.formality === null ? null : formalityLabel(item.formality)],
    ['気温の目安', formatTempRange(item.temp_min, item.temp_max)],
    ['タグ', item.tags.join('・')],
    ['購入日', formatDate(item.purchase_date)],
    ['購入場所', item.purchase_place],
    [
      '商品ページ',
      url && (
        <a className="text-link" href={url} target="_blank" rel="noopener noreferrer">
          {new URL(url).hostname}
        </a>
      ),
    ],
  ]

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await deleteItem(item)
      replaceRoute(link('/'))
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <>
      <article className="detail">
        <div className="visual">
          <ItemImage item={item} eager />
          <div className="visual-bar">
            <a className="icon-button" href={link('/')} aria-label="戻る">
              <BackIcon />
            </a>
            <FavoriteButton item={item} />
          </div>
          <p className="visual-label" aria-hidden="true">
            {categoryLabel(item.category)}
          </p>
        </div>
        <div className="detail-body">
          {item.brand_name && <p className="detail-brand">{item.brand_name}</p>}
          <h1 className="detail-name">{item.name || '名前なし'}</h1>

          <ul className="tags" aria-label="色・季節・カテゴリ">
            {(item.colors ?? []).map((c) => (
              <li key={c}>
                <ColorDot color={c} />
                {resolveColor(c).label}
              </li>
            ))}
            {seasons && <li>{seasons}</li>}
            <li>{categoryLabel(item.category)}</li>
          </ul>

          <dl className="stats">
            <div>
              <dt>着用回数</dt>
              <dd>
                {item.wear_count ?? 0}
                <small>回</small>
              </dd>
            </div>
            <div>
              <dt>最終着用</dt>
              <dd>
                {formatDate(item.last_worn_at) ?? '—'}
                <small>{weekday(item.last_worn_at)}</small>
              </dd>
            </div>
            <div>
              <dt>購入価格</dt>
              <dd>{formatPrice(item.purchase_price) ?? '—'}</dd>
            </div>
            <div>
              <dt>1回あたり</dt>
              <dd>{formatPrice(costPerWear(item.purchase_price, item.wear_count)) ?? '—'}</dd>
            </div>
          </dl>

          <WearAction
            done={todayLog !== undefined}
            onWear={() => logWear([item.id])}
            onUndo={todayLog ? () => deleteWear([todayLog]) : null}
          />

          <dl className="specs">
            {specs.map(
              ([label, value]) =>
                value && (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ),
            )}
          </dl>

          <div className="button-row">
            <button
              type="button"
              className="button button-outline"
              disabled={offline !== null}
              onClick={() => {
                setError(null)
                setConfirming(true)
              }}
            >
              削除
            </button>
            <EditLink className="button button-accent" path={`/item/${item.id}/edit`}>
              編集
            </EditLink>
          </div>
        </div>
      </article>

      {confirming && (
        <ConfirmDialog
          title="このアイテムを削除しますか？"
          body={`「${item.name || '名前なし'}」と写真、着用の記録を削除します。元に戻せません。`}
          confirmLabel="削除する"
          busy={busy}
          error={error}
          onConfirm={remove}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  )
}
