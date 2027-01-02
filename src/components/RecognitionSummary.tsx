import { canFindProducts } from '../lib/products'
import { buildSearchLinks, type FillRow, type RecognitionResult } from '../lib/recognize'
import type { ImportedProduct } from '../lib/types'
import { ProductFinder } from './ProductFinder'

/** AIの認識結果と、商品ページの候補・探すためのリンク */
export function RecognitionSummary({
  result,
  photo,
  rows,
  demo,
  autoFind,
  onPickProduct,
}: {
  result: RecognitionResult
  /** 認識に使った写真 */
  photo: File
  rows: FillRow[]
  demo: boolean
  /** 続けて商品候補を探す */
  autoFind: boolean
  onPickProduct: (url: string, product: ImportedProduct, pageRead: boolean) => void
}) {
  const searches = buildSearchLinks(result.search_keywords)
  const filled = rows.filter((r) => r.filled).length
  return (
    <div className="recognition">
      <h3>{demo ? '認識結果の見本（デモ）' : 'AIの認識結果'}</h3>
      <p role="status">
        {demo && '実際にAIが認識したものではありません。'}
        {filled > 0
          ? `${filled}項目を入れました。間違っていることもあるので、確認してください。名前などは下の欄で直せます。`
          : '新しく入れた項目はありません。入力済みの内容はそのままです。'}
      </p>
      {rows.length > 0 && (
        <dl className="recognition-rows">
          {rows.map((r) => (
            <div key={r.key}>
              <dt>{r.label}</dt>
              <dd>
                {r.value}
                {r.lowConfidence && <span className="recognition-low">自信低め</span>}
                {!r.filled && <span className="recognition-note">入力済みのため、変えていません</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {result.tags.length > 0 && (
        <p>
          <span className="recognition-note">特徴タグ（保存すると一緒に登録されます）</span>
          {result.tags.map((t) => t.tag).join('・')}
        </p>
      )}
      <h3>商品ページを探す</h3>
      {canFindProducts(result) ? (
        <ProductFinder
          result={result}
          photo={photo}
          autoStart={autoFind}
          onPick={onPickProduct}
        />
      ) : (
        <p className="notice">写真から検索の手がかりを読み取れなかったため、商品候補は探していません。</p>
      )}
      {searches.length > 0 && (
        <>
          <p>候補に正しい商品がなければ、検索語から自分で探せます。</p>
          <ul className="recognition-search">
            {searches.map(({ keyword, links }) => (
              <li key={keyword}>
                {keyword}
                <div className="search-links">
                  {links.map(({ site, url }) => (
                    <a
                      key={site}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${site}で「${keyword}」を探す（新しいタブ）`}
                    >
                      {site}
                    </a>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <p className="hint">
            見つけた商品ページのURLを上の「商品ページURL」に貼って「読み取る」と、名前・ブランド・画像を取り込めます
            {demo ? '（ログインすると使えます）。' : '。'}
            AIが入れたままの名前とブランドは、商品ページの内容に置き換わります。
          </p>
        </>
      )}
    </div>
  )
}
