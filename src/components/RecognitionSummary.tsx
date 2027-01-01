import { buildSearchLinks, type FillRow, type RecognitionResult } from '../lib/recognize'

/** AIの認識結果と、商品ページを探すリンク */
export function RecognitionSummary({
  result,
  rows,
  demo,
}: {
  result: RecognitionResult
  rows: FillRow[]
  demo: boolean
}) {
  const searches = buildSearchLinks(result.search_keywords)
  const filled = rows.filter((r) => r.filled).length
  return (
    <div className="recognition">
      <h3>{demo ? '認識結果の見本（デモ）' : 'AIの認識結果'}</h3>
      <p role="status">
        {demo && '実際にAIが認識したものではありません。'}
        {filled > 0
          ? `${filled}項目を入れました。間違っていることもあるので、下の欄で確認してください。`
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
      {searches.length > 0 && (
        <>
          <h3>商品ページを探す</h3>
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
            見つけた商品ページのURLを下に貼って「読み取る」と、名前・価格・画像を取り込めます
            {demo ? '（ログインすると使えます）。' : '。'}
            AIが入れたままの名前とブランドは、商品ページの内容に置き換わります。
          </p>
        </>
      )}
    </div>
  )
}
