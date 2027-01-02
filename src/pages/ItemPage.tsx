import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BackIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { ColorDot, ConfirmDialog, EditLink, FavoriteButton, WearAction } from '../components/parts'
import { loadMainImage, toFillTarget, toItemFields } from '../lib/autofill'
import { resolveColor } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import { dateKey, formatDate, formatTempRange, safeHttpUrl, weekday } from '../lib/format'
import { initialImages, sameMain } from '../lib/itemImages'
import { categoryLabel, formalityLabel, seasonsLabel } from '../lib/labels'
import { AI_DAILY_LIMIT, AI_DISCLOSURE, refreshFromRecognition } from '../lib/recognize'
import { replaceRoute } from '../lib/router'
import type { ClosetItem } from '../lib/types'
import { useHref, useStore, useToast } from '../store'
import { useAction } from '../useAction'

export function ItemPage({ item }: { item: ClosetItem }) {
  const { data, offline, repo, saveItemQuietly, deleteItem, logWear, deleteWear } = useStore()
  const toast = useToast()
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
    [
      '商品ページ',
      url && (
        <a className="text-link" href={url} target="_blank" rel="noopener noreferrer">
          {new URL(url).hostname}
        </a>
      ),
    ],
  ]

  const rereading = useAction()
  // 読み取りを待つ間に一覧が読み直されても、新しい値に対して空欄かどうかを判断するための控え
  const latest = useRef<ClosetItem | null>(item)
  useEffect(() => {
    latest.current = item
    return () => {
      latest.current = null // 画面を離れた
    }
  }, [item])

  /**
   * 保存済みの写真を読み直し、特徴とタグを新しい結果に替える。名前などは空のときだけ入れる。
   * 変えた項目だけが送られ、写真には触れない
   */
  function reread() {
    return rereading.run(async () => {
      const images = initialImages(item)
      // 登録済みのブランドを、素材などを見分けるヒントにする。写真と合わなければ使われない
      const result = await repo.recognizeItem(await loadMainImage(repo, images), {
        hint: item.brand_name ?? '',
      })
      const now = latest.current
      // 離れた先で編集しているかもしれないので、あとから書き換えない
      if (!now) {
        toast('画面を離れたため、AIの読み直しを中止しました。')
        return
      }
      if (!sameMain(initialImages(now), images)) {
        throw new Error('読み取り中に写真が変わりました。もう一度お試しください。')
      }
      const { brand, ...features } = refreshFromRecognition(toFillTarget(now), result)
      const { size, original_url, image_url } = now
      const { warning } = await saveItemQuietly({
        id: now.id,
        previous: now,
        fields: toItemFields(features, { size, original_url, image_url }),
        brandName: brand,
        photo: null,
        siteImage: null,
        removePhoto: false,
        aiTags: result.tags.length > 0 ? result.tags : undefined,
      })
      toast(warning ?? 'AIで読み直して、特徴を更新しました。')
    })
  }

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

          {initialImages(item).main !== null && (
            <div className="recognize reread">
              <button
                type="button"
                className="button button-outline button-full"
                disabled={rereading.busy || offline !== null}
                onClick={reread}
              >
                {rereading.busy ? 'AIで読み取っています…' : 'AIで読み直す'}
              </button>
              <p className="hint">
                素材・柄・フォーマル度・気温の目安・タグを、写真から読み取った新しい内容に替えます。名前・カテゴリ・色・季節・ブランドは、空のときだけ入れます。
                {repo.demo
                  ? 'デモでは、写真の送信も保存もしません。'
                  : `押すと、${AI_DISCLOSURE}${item.brand_name ? '登録済みのブランド名も、ヒントとして一緒に送ります。' : ''}1日の回数（${AI_DAILY_LIMIT}回）を1回分使います。`}
              </p>
              {rereading.error && (
                <p className="form-error" role="alert">
                  {rereading.error}
                </p>
              )}
            </div>
          )}

          <div className="button-row">
            <button
              type="button"
              className="button button-outline"
              disabled={offline !== null || rereading.busy}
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
