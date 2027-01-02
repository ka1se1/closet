import { useEffect, useId, useRef, useState } from 'react'
import { errorMessage } from '../lib/errors'
import {
  canFindProducts,
  describeCandidate,
  lacksCloseMatch,
  LOW_SIMILARITY,
  suggestionDocument,
  toPickedProduct,
  type ProductCandidate,
} from '../lib/products'
import type { RecognitionResult } from '../lib/recognize'
import type { ImportedProduct } from '../lib/types'
import { useStore } from '../store'
import { useAction } from '../useAction'

type Row = {
  candidate: ProductCandidate
  /** 商品ページから読み取った内容。読み取り中と失敗のときは null */
  product: ImportedProduct | null
  error: string | null
}

/**
 * 認識結果から商品ページの候補を探し、選ばせる。候補はこの部品だけが持つので、
 * 認識結果が捨てられて表示が消えると、一緒に捨てられる
 */
export function ProductFinder({
  result,
  photo,
  hint,
  autoStart,
  onPick,
}: {
  result: RecognitionResult
  /** 認識に使った写真。候補の画像と見比べて、似ている順に並べるために送る */
  photo: File
  /** ブランド・モデル名のヒント。なければ空文字。認識のあとで変えても、次に探すときに使う */
  hint: string
  /** 表示したらすぐに探す。「AIで商品候補を探す」から続けて進むとき */
  autoStart: boolean
  /** pageRead が false なら、ページを読み取れず、検索時の情報だけを渡している */
  onPick: (url: string, product: ImportedProduct, pageRead: boolean) => void
}) {
  const { repo } = useStore()
  const id = useId()
  const finding = useAction()
  const picking = useAction()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [picked, setPicked] = useState<string | null>(null)

  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 一覧のための読み取りと、選んだときの読み取りを、二重に行わないための控え
  const pages = useRef(new Map<string, Promise<ImportedProduct>>())

  /** 商品ページを読み取り、結果を一覧に反映する。失敗したものは、次に呼ばれたとき取り直す */
  function loadPage(url: string): Promise<ImportedProduct> {
    const known = pages.current.get(url)
    if (known) return known
    const update = (change: Partial<Row>) =>
      setRows((rs) => rs && rs.map((r) => (r.candidate.url === url ? { ...r, ...change } : r)))
    const page = repo.importUrl(url).then(
      (product) => {
        update({ product, error: null })
        return product
      },
      (e: unknown) => {
        pages.current.delete(url)
        update({ error: errorMessage(e) })
        throw e
      },
    )
    pages.current.set(url, page)
    return page
  }

  function find() {
    picking.clear()
    return finding.run(async () => {
      const found = await repo.findProducts(result, photo, { hint })
      if (!alive.current) return
      setPicked(null)
      setSuggestions(found.suggestions)
      setRows(found.candidates.map((candidate) => ({ candidate, product: null, error: null })))
      // 写真と正式な名前は、表示を待たせずに後から補う。控えがあれば、それを使う
      for (const { url } of found.candidates) {
        loadPage(url).then(
          (product) =>
            setRows((rs) => rs && rs.map((r) => (r.candidate.url === url ? { ...r, product } : r))),
          () => {}, // 失敗は loadPage が一覧に出す
        )
      }
    })
  }

  const searchable = canFindProducts(result, hint)

  // 1日の回数を使うので、描き直しがあっても1回しか始めない。手がかりがなくて始めなかったときも、
  // あとからヒントを入力している途中で始まらないよう、表示した時点だけで決める
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (autoStart && searchable) void find()
  })

  /** ページを読み取れない候補も、検索時の情報で取り込む。自動の読み取りを断る店があるため */
  function pick(candidate: ProductCandidate) {
    const { url } = candidate
    return picking.run(async () => {
      const product = await loadPage(url).catch(() => null)
      // 待っている間に写真が変わったら、その写真の商品ではないので入れない
      if (!alive.current) return
      onPick(url, toPickedProduct(candidate, product), product !== null)
      setPicked(url)
    })
  }

  const allFailed = rows !== null && rows.length > 0 && rows.every((r) => r.error !== null)
  const compared = rows?.some((r) => r.candidate.similarity !== null) ?? false

  return (
    <div className="finder">
      {!searchable && !rows && (
        <p className="notice">
          写真から検索の手がかりを読み取れなかったため、商品候補は探していません。上のヒントにブランドやモデル名を入れると探せます。
        </p>
      )}
      <button
        type="button"
        className="button button-full button-outline"
        disabled={!searchable || finding.busy || picking.busy}
        onClick={find}
      >
        {finding.busy ? '商品候補を探しています…' : rows ? '候補を探し直す' : '商品候補を探す'}
      </button>
      <p className="hint">
        {repo.demo
          ? 'デモでは検索せず、見本の候補を出します。'
          : '押すたびに、認識と共通の1日の回数を1回分使います。認識結果の文字とヒントを検索サービスのTavilyに送って商品ページを探し（写真は送りません）、見つかった候補と、縮小した写真・ヒントをGoogleのGemini APIで見比べます。'}
      </p>
      {finding.error && (
        <p className="form-error" role="alert">
          {finding.error}
        </p>
      )}
      {rows?.length === 0 && !finding.busy && (
        <p className="notice" role="status">
          写真とよく似た候補は見つかりませんでした。上の「Googleレンズで探す」のほうが当たることがあります。下の検索語から探して、URLを貼ることもできます。
        </p>
      )}
      {rows && rows.length > 0 && (
        <>
          <p role="status">
            {rows.length}件の候補があります。正しい商品をタップすると、写真と情報を取り込みます。
            {compared
              ? '写真に似ている順に並べています。'
              : '写真とは見比べられなかったため、検索で見つかった順に並べています。'}
          </p>
          {/* 件数だけを見て、正しい商品があると思わせない */}
          {lacksCloseMatch(rows.map((r) => r.candidate)) && (
            <p className="notice" role="status">
              写真とよく似た候補は見つかっていません。下の候補は別の商品かもしれません。上の「Googleレンズで探す」のほうが当たることがあります。
            </p>
          )}
          {allFailed && (
            <p className="notice" role="status">
              どの候補もページを読み取れませんでした。{rows[0].error}
              候補を選べば、検索時の情報（名前や写真など）だけを取り込めます。
            </p>
          )}
          <ul className="candidates">
            {rows.map(({ candidate, product, error }, i) => {
              const { url, similarity } = candidate
              const { title, shop, image } = describeCandidate(candidate, product)
              return (
                <li key={url}>
                  <button
                    type="button"
                    className="candidate"
                    aria-pressed={picked === url}
                    aria-label={`「${title}」（${shop}）を選ぶ`}
                    aria-describedby={compared ? `${id}-${i}` : undefined}
                    disabled={picking.busy || finding.busy}
                    onClick={() => pick(candidate)}
                  >
                    <Thumbnail url={image} />
                    <span className="candidate-text">
                      <span className="candidate-title">{title}</span>
                      <span className="recognition-note">{shop}</span>
                      {compared && (
                        <span className="candidate-similarity" id={`${id}-${i}`}>
                          {similarity === null
                            ? '写真と見比べていません'
                            : `似ている度 ${Math.round(similarity * 100)}%`}
                          {similarity !== null && similarity < LOW_SIMILARITY && (
                            <span className="recognition-low">別の商品かもしれません</span>
                          )}
                        </span>
                      )}
                      {picked === url && <span className="candidate-picked">取り込みました</span>}
                      {!product && (
                        <span className="recognition-note">
                          {error
                            ? 'ページを読み取れませんでした（検索時の情報を使います）'
                            : 'ページを読み取っています…'}
                        </span>
                      )}
                    </span>
                  </button>
                  <a
                    className="candidate-link"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`「${title}」のページを開く（新しいタブ）`}
                  >
                    開く
                  </a>
                </li>
              )
            })}
          </ul>
          {picking.error && (
            <p className="form-error" role="alert">
              この候補は取り込めませんでした。ほかの候補も選べます。{picking.error}
            </p>
          )}
        </>
      )}
      {/* Google検索（Gemini）で探すときだけ届き、規約上、検索結果と一緒に表示する。今のTavilyでは空。外から来たHTMLなので、スクリプトも同一オリジンも許可しない */}
      {suggestions.map((html, i) => (
        <iframe
          key={html}
          className="search-suggestions"
          title={`Google検索の関連キーワード${suggestions.length > 1 ? i + 1 : ''}`}
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={suggestionDocument(html)}
        />
      ))}
    </div>
  )
}

function Thumbnail({ url }: { url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  return (
    <span className="candidate-image">
      {url && url !== failedUrl && (
        <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />
      )}
    </span>
  )
}
