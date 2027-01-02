// 検索に使う手がかりの検査、検索語の組み立て、検索結果からの候補の取り出しと順位付け。

export const MAX = {
  name: 80,
  short: 40,
  keyword: 60,
  colors: 5,
  tags: 8,
  keywords: 6,
  /** 画面（src/lib/hint.ts）と recognize-item の上限と同じにする */
  hint: 60,
  title: 120,
  url: 2000,
  /** 検索の回数。増やすと、その分だけ Tavily のクレジットを使う */
  queries: 3,
  /** 写真と見比べる候補 */
  compared: 8,
  candidates: 5,
}

/** 写真の認識結果の要約。上限は recognize-item が返す長さと件数に合わせてある */
export type ProductQuery = {
  name: string | null
  brand: string | null
  category: string | null
  pattern: string | null
  material: string | null
  colors: string[]
  tags: string[]
  search_keywords: string[]
  /** 利用者が入れた、ブランドやモデル名のヒント。なければ項目ごとない */
  hint?: string
}

/** 検索で見つかった、商品ページらしいもの */
export type Found = {
  title: string
  url: string
  /** 名前を知っている店だけ。ほかは null（画面ではドメインを出す） */
  shop: string | null
  /** 検索サービスがページから見つけた画像。商品の写真とは限らない */
  image_url: string | null
}

/** 画面に返す候補。similarity は元の写真とどれだけ似ているか（0〜1）で、見比べていなければ null */
export type Candidate = Found & { similarity: number | null }

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

// ------------------------------------------------------------- 入力の検査

/**
 * 利用者が入れたヒントを整える。recognize-item の cleanHint と同じ処理。
 * 文字列でなければ、ヒントなし（空文字）として扱う
 */
export function cleanHint(v: unknown): string {
  if (typeof v !== 'string') return ''
  const s = v.replace(/[\p{Cc}\p{Cf}\s"`\\<>{}[\]]+/gu, ' ').trim()
  return [...s].slice(0, MAX.hint).join('').trim()
}

/**
 * 検索の手がかりを取り出す。切り詰めずに、長すぎるもの・多すぎるもの・改行を含むものは
 * 全体を断る（null）。認識結果にはありえない形で、別の指示を混ぜ込もうとしたものとみなす。
 * ヒントは手入力なので、断らずに整えて使う
 */
export function parseQuery(body: unknown): ProductQuery | null {
  const q = record(record(body).query)
  const hint = cleanHint(record(body).hint)
  let valid = true
  const text = (v: unknown, max: number): string | null => {
    if (v === null || v === undefined) return null
    if (typeof v !== 'string' || [...v].length > max || /[\p{Cc}\u2028\u2029]/u.test(v)) {
      valid = false
      return null
    }
    return v.trim() || null
  }
  const texts = (v: unknown, max: number, count: number): string[] => {
    if (v === null || v === undefined) return []
    if (!Array.isArray(v) || v.length > count) {
      valid = false
      return []
    }
    return v.flatMap((x) => text(x, max) ?? [])
  }
  const query: ProductQuery = {
    name: text(q.name, MAX.name),
    brand: text(q.brand, MAX.short),
    category: text(q.category, MAX.short),
    pattern: text(q.pattern, MAX.short),
    material: text(q.material, MAX.short),
    colors: texts(q.colors, MAX.short, MAX.colors),
    tags: texts(q.tags, MAX.short, MAX.tags),
    search_keywords: texts(q.search_keywords, MAX.keyword, MAX.keywords),
    ...(hint && { hint }),
  }
  return valid && (query.name || query.search_keywords.length > 0 || hint) ? query : null
}

/** 大文字・小文字と全角・半角の違いをなくす */
const fold = (s: string) => s.normalize('NFKC').toLowerCase()

/** 紹介記事より日本の商品ページを出やすくするために足す語 */
const SHOPPING = '通販'

const CATEGORY_LABEL = new Map([
  ['tops', 'トップス'],
  ['outer', 'アウター'],
  ['bottoms', 'ボトムス'],
  ['shoes', 'シューズ'],
  ['onepiece', 'ワンピース'],
  ['accessory', '小物'],
])

/** 空白で語に分け、同じ語は1回にする。キーは比べるための形、値は元の書き方 */
function uniqueWords(parts: (string | null | undefined)[]): Map<string, string> {
  const words = new Map<string, string>()
  for (const word of parts.flatMap((p) => p?.split(/\s+/).filter(Boolean) ?? [])) {
    if (!words.has(fold(word))) words.set(fold(word), word)
  }
  return words
}

/**
 * 検索語を、的を絞ったものから順に最大3件作る。1つの言い回しでは見つからない商品を拾うため、
 * 切り口を変える。使う語が同じものは1件にまとめ、手がかりが乏しければ件数を減らす。
 * ヒントがあれば、ヒントだけ、ヒント+色+カテゴリ、の順に先に使う。ヒントが間違っていても
 * 見つかるよう、残りは認識結果だけで作る
 */
export function buildSearchTexts(query: ProductQuery): string[] {
  const { brand, name, category, colors, tags, search_keywords: keywords, hint } = query
  const label = CATEGORY_LABEL.get(category ?? '')
  const texts: Map<string, string>[] = []
  if (hint) {
    const detailed = uniqueWords([hint, colors[0], label, SHOPPING])
    // ブランド名だけのヒントは、それだけで探すと広すぎるので、色とカテゴリを足したものだけにする
    const brandWords = uniqueWords([brand])
    const onlyBrand = [...uniqueWords([hint]).keys()].every((w) => brandWords.has(w))
    texts.push(...(onlyBrand ? [detailed] : [uniqueWords([hint, SHOPPING]), detailed]))
  }

  // 素材や柄まで足すと絞りすぎるので、色だけを、検索語がないときに補う
  texts.push(uniqueWords([brand, name, keywords[0] ?? colors[0], SHOPPING]))

  // 1件目とは違う書き方のページに当てるため、残りの検索語から日本語を含まないものを優先する
  const rest = keywords.slice(1)
  texts.push(uniqueWords([rest.find((k) => !/[\p{sc=Hira}\p{sc=Kana}\p{sc=Han}]/u.test(k)) ?? rest[0]]))

  // 色とカテゴリだけでは広すぎるので、ブランドか、形の特徴があるときだけ使う
  const feature = brand ?? tags[0]
  if (label && feature && colors[0]) {
    texts.push(uniqueWords([brand, colors[0], brand ? null : feature, label, SHOPPING]))
  }

  const out = new Map<string, string>()
  for (const words of texts) {
    // 語の順と「通販」の有無だけの違いは、同じ検索とみなす
    const key = [...words.keys()].filter((w) => w !== SHOPPING).sort().join(' ')
    // ヒントのほかに手がかりがないと、認識結果で作る分は「通販」だけになるので使わない
    if (!key && out.size > 0) continue
    if (words.size > 0 && !out.has(key)) out.set(key, [...words.values()].join(' '))
  }
  return [...out.values()].slice(0, MAX.queries)
}

// ------------------------------------------------------------- URLの選別

/** 商品ページを置いていないサイト。サブドメインも含む */
const EXCLUDED_HOSTS = [
  'google.com', 'google.co.jp', 'youtube.com', 'youtu.be', 'instagram.com', 'facebook.com',
  'twitter.com', 'x.com', 'threads.net', 'threads.com', 'tiktok.com', 'pinterest.com',
  'pinterest.jp', 'line.me', 'reddit.com', 'note.com', 'ameblo.jp', 'hatenablog.com',
  'wikipedia.org',
]
const PRODUCT_SEGMENT = /^(?:products?|goods|items?|detail|dp)$/i
const SEARCH_SEGMENT = /^(?:search|searches)$/i
/** 記事の置き場所。商品の写真が載っていると見比べでも上位に来るので、「/products/」などがあっても通さない */
const ARTICLE_SEGMENT =
  /^(?:archives|blogs?|columns?|guides?|how-?to|articles?|news|magazines?|story|stories|journals?|media)$/i
const LISTING_SEGMENT = /^(?:s|lists?|category|categories|collections?|ranking|brands?|tags?|features?)$/i
const SEARCH_PARAM = /^(?:q|query|keywords?|search|search_?word)$/i
/** 広告などの計測用。同じページが別のURLに見えるのを防ぐ */
const TRACKING_PARAM = /^(?:utm_.+|gclid|gbraid|wbraid|fbclid|yclid|srsltid)$/i

/** 商品ページらしいURLなら、計測用の部分を除いて返す。違えば null */
export function productUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || input.length > MAX.url) return null
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  // import-url が読み取れる形に合わせる
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
  const host = url.hostname.toLowerCase()
  if (EXCLUDED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null
  if (host.startsWith('search.')) return null

  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key)
  }
  const segments = url.pathname.split('/').filter(Boolean)
  const params = [...url.searchParams.keys()]
  if (segments.length === 0 && params.length === 0) return null // トップページ
  if (segments.some((s) => SEARCH_SEGMENT.test(s) || ARTICLE_SEGMENT.test(s))) return null
  // 「/products」で終わり、商品を指す引数もなければ一覧
  if (params.length === 0 && /^(?:products|goods|items)$/i.test(segments.at(-1) ?? '')) return null
  // 「/collections/x/products/y」や「/dp/x?keywords=…」は商品ページ
  if (!segments.some((s) => PRODUCT_SEGMENT.test(s))) {
    if (segments.some((s) => LISTING_SEGMENT.test(s))) return null
    if (params.some((p) => SEARCH_PARAM.test(p))) return null
  }
  return url
}

/** 場所（ドメインとパス）を比べるための形。www・末尾の/・文字の表し方の違いを無視する */
function placeKey(url: URL): string {
  let path = url.pathname.replace(/\/+$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // 読めない表記は、そのまま比べる
  }
  return `${url.hostname.toLowerCase().replace(/^www\./, '')}${path}`
}

/** 同じページかを比べるための形。placeKey に加えて、引数の順の違いを無視する */
function urlKey(url: URL): string {
  const params = new URLSearchParams(url.searchParams)
  params.sort()
  return `${placeKey(url)}?${params}`
}

// ------------------------------------------------------------- 応答の読み取り

function clean(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  if (!s || /^(?:null|none|n\/a|unknown|不明|なし)$/i.test(s)) return null
  return [...s].slice(0, max).join('').trim()
}

/** ドメインから名前が分かる店。サブドメインも含み、先に合ったものを使う */
const SHOPS: [host: string, name: string][] = [
  ['brandavenue.rakuten.co.jp', 'Rakuten Fashion'],
  ['item.rakuten.co.jp', '楽天市場'],
  ['shopping.yahoo.co.jp', 'Yahoo!ショッピング'],
  ['amazon.co.jp', 'Amazon'],
  ['zozo.jp', 'ZOZOTOWN'],
  ['uniqlo.com', 'ユニクロ'],
  ['gu-global.com', 'GU'],
  ['mercari.com', 'メルカリ'],
]

function shopName({ hostname }: URL): string | null {
  return SHOPS.find(([host]) => hostname === host || hostname.endsWith(`.${host}`))?.[1] ?? null
}

/**
 * 紹介記事の題名に使われる言い回し。fold した題名に使う。「ガイド」「まとめ」は商品の題名にも入るので、
 * 「ガイドジャケット」「Guide Pants」「まとめ買い」のように、ほかの語へ続くものは記事とみなさない
 */
const ARTICLE_TITLE = new RegExp(
  [
    '売ってい?ない', 'どこで(?:買|売)', '買える(?:店|場所)', '再販情報', '在庫確認', '保存版',
    '徹底(?:解説|比較|検証)', String.raw`\d\s*選(?![べ手択])`, 'まとめ(?!買|売|て)',
    '(?:サイズ|購入|完全|選び方)ガイド', String.raw`ガイド(?!\s*[\p{sc=Kana}ー])`,
    String.raw`\b(?:size|sizing|fit|buying|buyer's|style|ultimate|complete) guide\b`,
    String.raw`\bguide\b(?!['’]|\s+(?!(?:to|for)\b)\p{L})`, String.raw`\bspecs\b`,
  ].join('|'),
  'u',
)

/** 商品の写真ではない画像（ロゴ・アイコン・読み込み中の仮の画像など）に使われる言葉 */
const NOT_PHOTO =
  /logo|icon(?!ic)|sprite|placeholder|spacer|blank(?!et)|loading|dummy|no[-_]?(?:image|img|photo)|now[-_]?printing|coming[-_]?soon|\.(?:svg|ico)$/i

/** 宣伝やお知らせの画像に使われる言葉。商品の写真のこともあるので、品番が同じなら後回しにとどめる */
const PROMOTION = /pop[-_]?up|banner|bnr|campaign|promo|coupon/
/** お知らせの小窓。素材の名前（モダール）でもあるので、商品用の置き場所のものも後回しにとどめる */
const MODAL = /modal/

/** 画像ではないファイルの拡張子。拡張子のない画像や、.php などで画像を返すURLもあるので、確かなものだけ */
const NOT_IMAGE_FILE = /\.(?:html?|pdf|js|css|json|xml|mp4|webm|mov)$/i

/** ページのURLにある品番らしい部分（JI2725 など）。画像のURLにもあれば、その商品の写真とみなせる */
function productCodes({ pathname, search }: URL): string[] {
  const text = `${pathname} ${search}`.toLowerCase().replace(/%[\da-f]{2}/g, ' ')
  const words = (text.match(/[a-z\d]{5,}/g) ?? []).filter((w) => /\d/.test(w))
  return [...words, ...(text.match(/\d{5,}/g) ?? [])]
}

/**
 * ページの画像から、商品の写真らしいものを1つ選ぶ。品番が同じもの、商品用の置き場所のもの、の順に
 * 優先し、差がなければ先にあるもの。宣伝などの画像しかなければ null。images は、URLの配列と { url } の配列のどちらでもよい
 */
export function pickImage(images: unknown, page: URL): string | null {
  if (!Array.isArray(images)) return null
  const codes = productCodes(page)
  const pagePlace = placeKey(page)
  let best: { href: string; score: number } | null = null
  for (const image of images as unknown[]) {
    const input = typeof image === 'string' ? image : record(image).url
    if (typeof input !== 'string' || input.length > MAX.url) continue
    let url: URL
    try {
      url = new URL(input.trim())
    } catch {
      continue
    }
    // import-url が取得できる形に合わせる
    if (url.protocol !== 'https:' || url.port || url.username || url.password) continue
    if (url.href.length > MAX.url) continue
    // ページ自身のURLが混ざることがある。計測用などの引数だけが違っても、ページとみなす
    if (placeKey(url) === pagePlace || NOT_IMAGE_FILE.test(url.pathname)) continue
    // 店のドメイン名に含まれる言葉では判断しない
    if (NOT_PHOTO.test(url.pathname) || NOT_PHOTO.test(url.search)) continue
    const path = `${url.pathname}${url.search}`.toLowerCase()
    const sameCode = codes.some((c) => path.includes(c))
    const productPlace = /product|goods|item/.test(path)
    const promotion = PROMOTION.test(path)
    const modal = MODAL.test(path)
    if (!sameCode && (promotion || (modal && !productPlace))) continue
    const score =
      (sameCode ? 4 : 0) +
      (productPlace ? 2 : 0) -
      (promotion || modal || path.includes('avatar') ? 3 : 0) -
      (/thumb/.test(path) ? 1 : 0)
    if (!best || score > best.score) best = { href: url.href, score }
  }
  return best?.href ?? null
}

/** 検索結果の件数（ログ用）と、商品ページらしいものだけの候補。形が想定外なら null */
export function readResults(body: unknown): { found: number; candidates: Found[] } | null {
  const { results } = record(body)
  if (!Array.isArray(results)) return null
  const out = new Map<string, Found>()
  for (const r of results.map(record)) {
    const url = productUrl(r.url)
    const title = clean(r.title, MAX.title)
    if (!url || !title || out.has(urlKey(url))) continue
    const shop = shopName(url)
    // 知っている店の商品名に、たまたま同じ言葉が入っていても落とさない
    if (!shop && ARTICLE_TITLE.test(fold(title))) continue
    out.set(urlKey(url), {
      title,
      url: url.href,
      shop,
      image_url: pickImage(r.images, url),
    })
  }
  return { found: results.length, candidates: [...out.values()] }
}

// ------------------------------------------------------------- 統合と順位付け

/** 語が含まれるか。英数字だけの語は、ほかの単語の一部（yoghurt の og など）では合ったとみなさない */
function includesWord(text: string, word: string): boolean {
  if (!/^[\x21-\x7e]+$/.test(word)) return text.includes(word)
  const escaped = word.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
  return new RegExp(`(?<![a-z\\d])${escaped}(?![a-z\\d])`).test(text)
}

const withoutHyphen = (s: string) => s.replaceAll('-', '')

/** 型番らしい語（JI2725、DD1391-100 など）か。「501」のような短い数は、ふつうの語として扱う */
const isCode = (word: string) =>
  /^[a-z\d-]+$/.test(word) && /\d/.test(word) && withoutHyphen(word).length >= 5

/** 手がかりとの一致を点にする。写真と見比べる前の、おおまかな順位に使う */
function textScore(title: string, query: ProductQuery): number {
  const text = fold(title)
  const brand = query.brand && fold(query.brand)
  const wordsOf = (parts: (string | null | undefined)[]) =>
    [...uniqueWords(parts).keys()].filter((w) => w !== SHOPPING && w !== brand)
  const codes = wordsOf([query.hint, query.name, ...query.search_keywords]).filter(isCode)
  /** 型番を除いた語のうち、題名にあるものの割合 */
  const ratio = (parts: (string | null | undefined)[]) => {
    const words = wordsOf(parts).filter((w) => !isCode(w))
    return words.length > 0 ? words.filter((w) => includesWord(text, w)).length / words.length : 0
  }
  return (
    (brand && includesWord(text, brand) ? 3 : 0) +
    // 型番が同じなら、ほぼ同じ商品。ハイフンの有無は店によって違う
    (codes.some((c) => includesWord(withoutHyphen(text), withoutHyphen(c))) ? 4 : 0) +
    // 検索語の数によって有利不利が出ないよう、割合にする
    ratio([query.name, ...query.search_keywords]) * 3 +
    // ヒントは本人が知っている名前なので、認識結果と同じ重みで別に足す
    ratio([query.hint]) * 3
  )
}

/** 検索ごとの候補を1つにまとめ、手がかりに合いそうな順に並べる。同じページは1件にする */
export function mergeResults(lists: Found[][], query: ProductQuery): Found[] {
  const merged = new Map<string, { found: Found; hits: number; rank: number }>()
  for (const list of lists) {
    for (const [rank, found] of list.entries()) {
      const key = urlKey(new URL(found.url))
      const same = merged.get(key)
      if (!same) {
        merged.set(key, { found, hits: 1, rank })
        continue
      }
      same.hits++
      same.rank = Math.min(same.rank, rank)
      // 画像は、どれかの検索で見つかっていれば使う
      if (!same.found.image_url) same.found = { ...same.found, image_url: found.image_url }
    }
  }
  return [...merged.values()]
    .map(({ found, hits, rank }) => ({
      found,
      score:
        textScore(found.title, query) +
        (found.shop ? 1 : 0) +
        (found.image_url ? 1.5 : 0) +
        (hits - 1) +
        1 / (rank + 1),
    }))
    .sort((a, b) => b.score - a.score) // 同点なら、先の検索で見つかったものが前
    .map(({ found }) => found)
}
