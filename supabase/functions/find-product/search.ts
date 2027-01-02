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
  queries: 4,
  /** 写真と見比べる候補。画像は1件1MBまでなので、この件数でも Gemini の1回の上限（20MB）に収まる */
  compared: 12,
  /** 候補1件につき控えておく画像。先頭を取得できないときに、次を試す */
  images: 3,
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
  /** 見比べに使う画像。image_url を先頭に、写真らしい順。関数の中だけで使い、画面には返さない */
  image_urls: string[]
}

/** 画面に返す候補。similarity は元の写真とどれだけ似ているか（0〜1）で、見比べていなければ null */
export type Candidate = Omit<Found, 'image_urls'> & { similarity: number | null }

/** 画面との取り決めにある項目だけを取り出す */
export const toCandidate = (
  { title, url, shop, image_url }: Found,
  similarity: number | null,
): Candidate => ({ title, url, shop, image_url, similarity })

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

// ------------------------------------------------------------- 柄・色・形の手がかり

const JAPANESE = /[\p{sc=Hira}\p{sc=Kana}\p{sc=Han}]/u

type Pattern = {
  /** 検索語に使う書き方 */
  word: string
  /** fold した文字に使う。英語の商品名とも照らし合わせる */
  match: RegExp
  /** 同じ系統の柄。総称（チェック）と具体的な柄（グレンチェック）を結び付ける */
  kind?: 'check' | 'stripe'
  /** 総称や、柄とは言い切れないもの。具体的な柄がどこにもないときだけ使う */
  broad?: true
}

/** 知っている柄。具体的なものを先に置く。「ドットボタン」「要チェック」のような別の意味の言葉は除く */
const PATTERNS: Pattern[] = [
  { word: 'グレンチェック', kind: 'check', match: /グレン ?チェック|グレン ?プレイド|\bglen ?-?(?:plaid|check)|\bprince of wales\b/ },
  { word: '千鳥格子', kind: 'check', match: /千鳥格子|千鳥柄|ハウンド ?トゥース|\bhound'?s? ?-?tooth\b/ },
  { word: 'タータンチェック', kind: 'check', match: /タータン ?チェック|タータン|\btartan\b/ },
  { word: 'ギンガムチェック', kind: 'check', match: /ギンガム ?チェック|ギンガム|\bgingham\b/ },
  { word: 'マドラスチェック', kind: 'check', match: /マドラス ?チェック|\bmadras\b/ },
  { word: 'ブロックチェック', kind: 'check', match: /(?:ブロック|バッファロー) ?チェック|\b(?:block|buffalo) ?(?:check|plaid)\b/ },
  { word: 'ウィンドウペン', kind: 'check', match: /ウ[ィイ]ンド[ウー] ?ペン|\bwindow ?-?pane\b/ },
  { word: 'アーガイル', kind: 'check', match: /アーガイル|\bargyle\b/ },
  { word: 'ピンストライプ', kind: 'stripe', match: /ピン ?ストライプ|\bpin ?-?stripe[sd]?\b/ },
  { word: 'ヘリンボーン', match: /ヘリンボー?ン|\bherringbone\b/ },
  { word: 'ペイズリー', match: /ペイズリー|\bpaisley\b/ },
  { word: 'レオパード', match: /レオパード|ヒョウ柄|豹柄|\bleopard\b/ },
  { word: '迷彩', match: /迷彩|カモフラージュ|カモ柄|\bcamo(?:uflage)?\b/ },
  { word: '花柄', match: /花柄|フローラル|\bfloral\b|\bflower print\b/ },
  { word: 'ドット', match: /ドット(?! ?(?:ボタン|釦|エア))|水玉|\b(?:polka ?-?)?dots?\b(?! button)/ },
  { word: 'ボーダー', match: /ボーダー(?!レス|ライン)|\bhorizontal stripes?\b/ },
  { word: 'チェック', kind: 'check', broad: true, match: /(?<!要)チェック(?!イン|アウト|済|し|する)|格子|\bplaid\b|\bcheck(?:s|ed|ered)?\b/ },
  { word: 'ストライプ', kind: 'stripe', broad: true, match: /ストライプ|\bstripe[sd]?\b/ },
  // 生地の名前なので、見た目の柄が分かっていれば、そちらを使う
  { word: 'ツイード', broad: true, match: /ツイード|\btweed\b/ },
]

const hasPattern = (text: string) => PATTERNS.some((p) => p.match.test(text))

/**
 * 服の柄。認識の pattern は「チェック」のような総称のことがあるので、同じ系統の具体的な柄を、
 * タグ・名前・検索語から探す。無地なら null。日本語の言い回しは、書かれていたもの（水玉など）を使う
 */
function findPattern({ pattern, tags, name, search_keywords }: ProductQuery): Pattern | null {
  const first = (texts: string[], patterns: Pattern[]): Pattern | null => {
    for (const text of texts) {
      for (const p of patterns) {
        const written = p.match.exec(fold(text))?.[0]
        if (written) return JAPANESE.test(written) ? { ...p, word: written.replaceAll(' ', '') } : p
      }
    }
    return null
  }
  const own = first([pattern ?? ''], PATTERNS)
  if (own && !own.broad) return own
  if (!own && /無地|\b(?:solid|plain)\b/.test(fold(pattern ?? ''))) return null
  const texts = [...tags, name ?? '', ...search_keywords]
  return (
    // 系統が違う柄は、裏地など別の部分の説明かもしれないので使わない
    first(texts, PATTERNS.filter((p) => !p.broad && (!own || (own.kind && p.kind === own.kind)))) ??
    own ??
    first(texts, PATTERNS.filter((p) => p.broad))
  )
}

/** 色の言い表し方。認識結果の色名と、商品の題名の両方に使う */
const COLORS = [
  /グレー(?!ド|ジュ)|灰色|チャコール|\b(?:gr[ae]y|gry|charcoal)\b/,
  /黒|ブラック|\b(?:black|blk)\b/,
  /白|ホワイト|\b(?:white|wht)\b/,
  /紺|ネイビー|\b(?:navy|nvy)\b/,
  /青|ブルー(?!ム|ス)|\bblue?\b/,
  /ベージュ|キャメル|\b(?:beige|beg|camel)\b/,
  /茶|ブラウン|\b(?:brown|brn|brw)\b/,
  /赤|(?<!ス)レッド|\bred\b/,
  /ボルドー|バーガンディ|\b(?:burgundy|bordeaux)\b/,
  /緑|グリーン|\bgreen\b/,
  /カーキ|オリーブ|\b(?:khaki|olive)\b/,
  /黄|イエロー|マスタード|\b(?:yellow|mustard)\b/,
  /ピンク|\bpink\b/,
  /紫|パープル|\bpurple\b/,
  /オレンジ|\borange\b/,
]
/** 店やブランドの名前に入っている、商品の色ではない言葉 */
const NOT_COLOR = /青山|(?:グリーン|ブラック|ブルー) ?レーベル|\b(?:green|black|blue) label\b|\bold navy\b/g

/** 服の種類を表す語の終わりと、英語での書き方。素材の名前でもある語（デニムなど）は入れない */
const GARMENTS: [ja: string, en: RegExp][] = [
  ['コート', /\bcoats?\b/], ['ジャケット', /\bjackets?\b/], ['ブルゾン', /\bblousons?\b/],
  ['パーカー', /\b(?:hoodies?|parkas?)\b/], ['スウェット', /\bsweatshirts?\b/], ['シャツ', /\bshirts?\b/],
  ['ブラウス', /\bblouses?\b/], ['カットソー', /\bcut ?(?:&|and) ?sewn?\b/], ['ニット', /\bknits?\b/],
  ['セーター', /\bsweaters?\b/], ['カーディガン', /\bcardigans?\b/], ['ベスト', /\bvests?\b/],
  ['パンツ', /\b(?:pants|trousers)\b/], ['スラックス', /\bslacks\b/], ['ジーンズ', /\bjeans\b/],
  ['スカート', /\bskirts?\b/], ['ワンピース', /\bdress(?:es)?\b/], ['スーツ', /\bsuits?\b/],
  ['スニーカー', /\bsneakers?\b/], ['ブーツ', /\bboots?\b/], ['ローファー', /\bloafers?\b/],
  ['サンダル', /\bsandals?\b/], ['シューズ', /\bshoes?\b/], ['バッグ', /\bbags?\b/],
  ['キャップ', /\bcaps?\b/], ['ハット', /\bhats?\b/], ['マフラー', /\b(?:mufflers?|scarf)\b/],
]
const garmentOf = (word: string) => GARMENTS.find(([ja]) => word.endsWith(ja))

/** 形の手がかりにならないタグ。丈・雰囲気・着る人・季節 */
const NOT_SHAPE =
  /丈$|カジュアル|フォーマル|きれいめ|綺麗め|ストリート|モード|モノトーン|シンプル|ベーシック|トラッド|クラシック|スポーティ|ミニマル|上品|大人|フェミニン|ガーリー|エレガント|ヴィンテージ|ビンテージ|レトロ|アメカジ|ナチュラル|^シック$|ビジネス|メンズ|レディース|ユニセックス|[春夏秋冬]/

type Clues = {
  pattern: Pattern | null
  /** 形の特徴を表すタグ（チェスターコート、ローカットなど） */
  tag: string | null
  /** 名前から分かる服の種類。タグだけで種類まで分かれば null */
  noun: string | null
}

/** 認識結果から、商品を見分ける手がかりになる柄と形を取り出す */
function findClues(query: ProductQuery): Clues {
  const pattern = findPattern(query)
  const categories = new Set([...CATEGORY_LABEL.keys(), ...CATEGORY_LABEL.values()])
  const colors = query.colors.map(fold)
  const tags = query.tags.filter((t) => {
    const tag = fold(t)
    if (hasPattern(tag) || categories.has(tag) || colors.includes(tag)) return false
    return garmentOf(tag) !== undefined || !NOT_SHAPE.test(tag)
  })
  // 「テーラード」が先にあっても、何の服かまで分かる「チェスターコート」を使う
  const tag = tags.find(garmentOf) ?? tags[0] ?? null
  if (tag && garmentOf(tag)) return { pattern, tag, noun: null }

  // 「グレーのグレンチェックコート」から「コート」を取り出す
  const known = uniqueWords([query.brand, query.hint])
  const rest = [...uniqueWords([query.name]).keys()]
    .filter((w) => !known.has(w))
    .map((w) => {
      const bare = PATTERNS.reduce((text, p) => text.replace(p.match, ''), w)
      return colors.reduce((text, c) => text.replace(c, ''), bare).replace(/^[の柄]+|の$/g, '')
    })
    .filter(Boolean)
  // 種類と分からない残りはモデル名などなので、ほかに形の手がかりがないときだけ使う
  const noun = rest.findLast(garmentOf) ?? (tag ? null : rest.join(' ') || null)
  return { pattern, tag, noun }
}

// ------------------------------------------------------------- 検索語

/**
 * 販売・商品ページのあるサイト。ここに絞った検索を1件混ぜ、まとめ記事などに押し出された商品を拾う。
 * サブドメインも含む
 */
export const SHOPPING_DOMAINS = [
  'zozo.jp', 'wear.jp', 'item.rakuten.co.jp', 'brandavenue.rakuten.co.jp', 'shopping.yahoo.co.jp',
  'mercari.com', 'amazon.co.jp', 'fril.jp',
]

/**
 * 記事を載せている、ファッション・芸能のメディア。写真が本物の商品に近く、見比べでも上位に来るので、
 * 検索の時点で外し、結果に出ても商品ページとみなさない。サブドメインも含む。服を売っているサイトは入れない。
 * hpplus.jp は通販（store.hpplus.jp）もあるので、雑誌ごとのサブドメインだけにする
 */
export const MEDIA_DOMAINS = [
  'mdpr.jp', 'otokomaeken.com', 'fashion-press.net', 'fashionsnap.com', 'wwdjapan.com', 'senken.co.jp',
  'vogue.co.jp', 'elle.com', 'gqjapan.jp', 'harpersbazaar.com', 'esquire.com', '25ans.jp',
  'mensnonno.jp', 'nonno.hpplus.jp', 'more.hpplus.jp', 'oggi.jp', 'domani.shogakukan.co.jp', 'classy-online.jp',
]

/** 検索1回分。includeDomains があれば、そのサイトの中だけを探す */
export type SearchPlan = { text: string; includeDomains?: string[] }

/**
 * 検索を、的を絞ったものから順に最大4件作る。1つの言い回しでは見つからない商品を拾うため、
 * 切り口を変える。柄があれば、どの検索にも必ず入れる。入れないと、同じブランドの無地の商品ばかりに
 * なるため。ブランド+カテゴリや、色+カテゴリだけの広い検索を作らないのも、同じ理由。
 * 使う語が同じものは1件にまとめ、手がかりが乏しければ件数を減らす。ヒントが間違っていても
 * 見つかるよう、ヒントを使わない検索も残す
 */
export function buildSearchPlans(query: ProductQuery): SearchPlan[] {
  const { brand, name, category, colors, search_keywords: keywords, hint } = query
  const { pattern, tag, noun } = findClues(query)
  const color = colors[0]
  const label = CATEGORY_LABEL.get(category ?? '')
  /** 形の語。「ローカット」だけでは何の服か分からないので、種類の語かカテゴリを添える */
  const shape = [tag, noun ?? (tag && garmentOf(tag) ? null : label)]

  const plans = new Map<string, SearchPlan>()
  /** base に、まだ含まれていない柄と extras を足して加える。同じ検索がすでにあれば、加えずに false */
  const add = (
    base: (string | null | undefined)[],
    extras: (string | null | undefined)[] = [],
    { shopping = true, includeDomains }: { shopping?: boolean; includeDomains?: string[] } = {},
  ): boolean => {
    const words = uniqueWords(base)
    const text = () => [...words.keys()].join(' ')
    if (pattern && !pattern.match.test(text())) words.set(fold(pattern.word), pattern.word)
    // 「グレンチェックチェスターコート」があれば「チェスターコート」は重ねない
    for (const [key, word] of uniqueWords(extras)) if (!includesWord(text(), key)) words.set(key, word)

    // 語の順、区切り方、「通販」の有無だけの違いは、同じ検索とみなす
    let key = [...words.keys()].filter((w) => w !== SHOPPING).join(' ')
    if (pattern) key = key.replace(pattern.match, ' $& ')
    for (const part of shape) if (part) key = key.replaceAll(fold(part), (found) => ` ${found} `)
    key = [...new Set(key.split(/\s+/).filter(Boolean))].sort().join(' ')
    // 手がかりがなく「通販」だけになるものは、ほかに検索があれば使わない
    if (!key && (plans.size > 0 || words.size === 0)) return false
    if (includeDomains) key += ' @'
    if (plans.has(key)) return false
    if (shopping) words.set(SHOPPING, SHOPPING)
    plans.set(key, { text: [...words.values()].join(' '), ...(includeDomains && { includeDomains }) })
    return true
  }
  /** サイトで店に絞るので「通販」は足さない */
  const addShops = () => add([], [color, ...shape], { shopping: false, includeDomains: SHOPPING_DOMAINS })
  const addNamed = () => add([brand, name, keywords[0] ?? color])

  // ブランド名だけのヒントは、それだけで探すと広すぎる。型番やモデル名なら、いちばんの手がかりになる
  const brandWords = uniqueWords([brand])
  const isModel = [...uniqueWords([hint]).keys()].some((w) => !brandWords.has(w))
  if (isModel) add([hint])

  if (pattern) {
    if (hint ?? brand) add([hint ?? brand], shape)
    addShops()
    // 検索語は、柄の入った日本語のものから、まだ使っていない言い回しを1件
    const japanese = keywords.filter((k) => JAPANESE.test(k))
    const named = japanese.filter((k) => pattern.match.test(fold(k)))
    for (const k of new Set([...named, ...japanese])) if (add([k], [], { shopping: false })) break
    addNamed()
    // サイトもブランドも絞らない。ブランドの公式サイトなどにある、似た商品を拾う
    add([], [color, ...shape])
    const english = keywords.find((k) => !JAPANESE.test(k))
    if (english) add([english], [], { shopping: false })
  } else {
    /** 形の特徴があり、何の服かも分かる。名前から取った形だけでは、addNamed と変わらない */
    const shaped = tag !== null && shape.some((w) => w && (garmentOf(w) || w === label))
    if (hint && (isModel || shaped)) add([hint], [color, ...shape])
    // 素材まで足すと絞りすぎるので、色だけを、検索語がないときに補う
    addNamed()
    // 1件目とは違う書き方のページに当てるため、残りの検索語から日本語を含まないものを優先する
    const rest = keywords.slice(1)
    add([rest.find((k) => !JAPANESE.test(k)) ?? rest[0]], [], { shopping: false })
    if (color && shaped) {
      if (!hint && brand) add([brand], [color, ...shape])
      addShops()
    }
  }
  return [...plans.values()].slice(0, MAX.queries)
}

/** 検索語だけの一覧 */
export const buildSearchTexts = (query: ProductQuery): string[] =>
  buildSearchPlans(query).map((p) => p.text)

// ------------------------------------------------------------- URLの選別

/** 商品ページを置いていないサイト。サブドメインも含む */
const EXCLUDED_HOSTS = [
  'google.com', 'google.co.jp', 'youtube.com', 'youtu.be', 'instagram.com', 'facebook.com',
  'twitter.com', 'x.com', 'threads.net', 'threads.com', 'tiktok.com', 'pinterest.com',
  'pinterest.jp', 'line.me', 'reddit.com', 'note.com', 'ameblo.jp', 'hatenablog.com', 'exblog.jp',
  'blog.fc2.com', 'blog.livedoor.jp',
  'wikipedia.org', ...MEDIA_DOMAINS,
]
const PRODUCT_SEGMENT = /^(?:products?|goods|items?|detail|dp)$/i
const SEARCH_SEGMENT = /^(?:search|searches)$/i
/** 記事の置き場所。商品の写真が載っていると見比べでも上位に来るので、「/products/」などがあっても通さない */
const ARTICLE_SEGMENT =
  /^(?:archives|blogs?|columns?|guides?|how-?to|articles?|news|magazines?|story|stories|journals?|media)$/i
/** レビューの一覧。「/review/item/1/…」「/products/x/reviews」のように商品用の置き場所と一緒でも、商品ページではない */
const REVIEW_SEGMENT = /^reviews?$/i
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
  if (/^(?:search|review)\./.test(host)) return null

  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key)
  }
  const segments = url.pathname.split('/').filter(Boolean)
  const params = [...url.searchParams.keys()]
  if (segments.length === 0 && params.length === 0) return null // トップページ
  if (segments.some((s) => SEARCH_SEGMENT.test(s) || ARTICLE_SEGMENT.test(s) || REVIEW_SEGMENT.test(s))) return null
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
  ['wear.jp', 'WEAR'],
  ['fril.jp', 'ラクマ'],
  ['paypayfleamarket.yahoo.co.jp', 'Yahoo!フリマ'],
  ['magaseek.com', 'MAGASEEK'],
]

function shopName({ hostname }: URL): string | null {
  return SHOPS.find(([host]) => hostname === host || hostname.endsWith(`.${host}`))?.[1] ?? null
}

/** 題名の区切り。「|」か、前後に空白のある「-」 */
const TITLE_BREAK = String.raw`(?:\||\s[-–—]\s)`
/** 題名の終わりか、次の区切り */
const PHRASE_END = String.raw`\s*(?:[!?]|$|${TITLE_BREAK})`

/** 文の終わり。「暖かさが話題！チェスターコート」のように、「！」のあとに商品名が続くものは含まない */
const SENTENCE_END = String.raw`\s*[!?]*\s*(?:$|${TITLE_BREAK})`

/**
 * 紹介記事の題名に使われる言い回し。fold した題名に使う。「ガイド」「まとめ」は商品の題名にも入るので、
 * 「ガイドジャケット」「Guide Pants」「まとめ買い」のように、ほかの語へ続くものは記事とみなさない。
 * 「コーデに」「着こなし」「特集」「厳選」「本命」「ランキング1位」「Essentials」なども、商品の宣伝やブランド名に
 * 使われるので、記事らしい続き方のときだけにする
 */
const ARTICLE_TITLE = new RegExp(
  [
    '売ってい?ない', 'どこで(?:買|売)', '買える(?:店|場所)', '再販情報', '在庫確認', '保存版',
    '徹底(?:解説|比較|検証)', String.raw`\d\s*選(?![べ手択])`, 'まとめ(?!買|売|て)',
    '(?:サイズ|購入|完全|選び方)ガイド', String.raw`ガイド(?!\s*[\p{sc=Kana}ー])`,
    String.raw`\b(?:size|sizing|fit|buying|buyer's|style|ultimate|complete) guide\b`,
    String.raw`\bguide\b(?!['’]|\s+(?!(?:to|for)\b)\p{L})`, String.raw`\bspecs\b`,
    String.raw`(?:ファッション|${TITLE_BREAK}[^|]*)メディア(?![\p{sc=Kana}ー]|\s*(?:掲載|紹介|で))`,
    String.raw`おすすめの?コーデ(?:ィネート)?(?!ィ|\s*セット)`, 'コーデ(?:ィネート)?集',
    'コーデに(?:本命|取り入れ|悩|困|迷)',
    `着こなし(?:方|術|例|集|(?:の|を)?(?:コツ|ポイント|解説|紹介)|${PHRASE_END})`, `特集${PHRASE_END}`,
    String.raw`厳選\s*\d+\s*(?:着|本|足|枚|ブランド|アイテム|モデル)(?!.*(?:セット|福袋))`, '厳選(?:して)?ご?紹介',
    String.raw`本命[^|]{0,15}は\s*(?:コレ|これ|どれ)`,
    // 「楽天ランキング1位獲得」は商品の宣伝
    String.raw`(?:人気ランキング|ランキング\s*(?:top|best|ベスト)?\s*\d)(?![^|]*(?:位|冠|獲得|受賞|入賞|入り))`,
    String.raw`ランキング\s*\d+\s*位(?:は|から|まで)`,
    // 「Glen Check: Trad Sport Coat Patterns」は記事、「Polo: Shirt with Patterns」は商品
    String.raw`:(?![^|]*\b(?:with|in)\b)[^|]*\bpatterns${PHRASE_END}`,
    String.raw`\b(?:style|wardrobe|pattern) essentials${PHRASE_END}`, String.raw`\bexplained${PHRASE_END}`,
    String.raw`\b(?:the|a|brief|short) history of\b`,
    // 「イケてるTシャツ」「着心地が話題のパンツ」は商品の宣伝
    `[がはも]イケてい?る(?:理由|${SENTENCE_END})`, `が話題(?:に|沸騰)?${SENTENCE_END}`,
    '(?:コーデ(?:ィネート)?|着回し)術',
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
 * ページの画像から、商品の写真らしいものを、よい順に MAX.images 件まで選ぶ。品番が同じもの、商品用の
 * 置き場所のもの、の順に優先し、差がなければ先にあるもの。宣伝などの画像しかなければ空。
 * images は、URLの配列と { url } の配列のどちらでもよい
 */
export function pickImages(images: unknown, page: URL): string[] {
  if (!Array.isArray(images)) return []
  const codes = productCodes(page)
  const pagePlace = placeKey(page)
  const usable = new Map<string, { sameCode: boolean; score: number }>()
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
    if (!usable.has(url.href)) usable.set(url.href, { sameCode, score })
  }
  const [best, ...others] = [...usable].sort(([, a], [, b]) => b.score - a.score)
  if (!best) return []
  // 予備が別の商品（おすすめ欄など）の写真だと、正しい候補を見比べで落としてしまう。
  // 品番で確かめられるときは、品番が同じものだけを予備にする
  const spare = others.filter(([, o]) => (best[1].sameCode ? o.sameCode : o.score >= 0))
  return [best, ...spare].slice(0, MAX.images).map(([href]) => href)
}

/** いちばん商品の写真らしい画像。なければ null */
export const pickImage = (images: unknown, page: URL): string | null => pickImages(images, page)[0] ?? null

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
    const images = pickImages(r.images, url)
    out.set(urlKey(url), { title, url: url.href, shop, image_url: images[0] ?? null, image_urls: images })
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

/** 題名の柄が合っているか。どの検索にも柄を入れても無地の商品は混ざるので、ほかの手がかりより重くする */
function patternScore(text: string, wanted: Pattern): number {
  if (wanted.match.test(text)) return 4
  const sameKind = PATTERNS.filter((p) => wanted.kind && p.kind === wanted.kind && p.match.test(text))
  // 「チェック」を探しているなら、タータンなども合っている
  if (wanted.broad) return sameKind.length > 0 ? 4 : 0
  // 「チェック」としか書いていない商品は、探している柄かもしれない。別の具体的な柄なら違う
  return sameKind.length > 0 && sameKind.every((p) => p.broad) ? 2 : 0
}

/** 手がかりとの一致を点にする。写真と見比べる前の、おおまかな順位に使う */
function textScore(title: string, query: ProductQuery, { pattern, tag, noun }: Clues): number {
  const text = fold(title)
  const brand = query.brand && fold(query.brand)
  const brandWords = uniqueWords([query.brand])
  const wordsOf = (parts: (string | null | undefined)[]) =>
    [...uniqueWords(parts).keys()].filter((w) => w !== SHOPPING && !brandWords.has(w))
  const codes = wordsOf([query.hint, query.name, ...query.search_keywords]).filter(isCode)
  const shape = [tag, noun].flatMap((w) => (w ? [fold(w)] : []))
  /** ほかで点にする語。検索語の割合でも数えると、ブランドが同じだけの商品が上位を占めてしまう */
  const counted = new Set([...wordsOf([query.hint]), ...shape, ...(pattern ? [fold(pattern.word)] : [])])
  /** 型番を除いた語のうち、題名にあるものの割合 */
  const ratio = (all: string[]) => {
    const words = all.filter((w) => !isCode(w))
    return words.length > 0 ? words.filter((w) => includesWord(text, w)).length / words.length : 0
  }

  const colorText = text.replace(NOT_COLOR, ' ')
  const sameColor = query.colors.map(fold).some((c) => {
    const known = COLORS.filter((re) => re.test(c))
    return known.length > 0 ? known.some((re) => re.test(colorText)) : colorText.includes(c)
  })
  /** 柄物を探しているのに、柄の名前がない。無地かもしれないが、書いていないだけのこともある */
  const unnamed = pattern !== null && !hasPattern(text)
  // 無地とあるか、違う色だけが書いてあれば、無地の商品とみなして下げる
  const looksPlain =
    unnamed &&
    (text.includes('無地') || (!sameColor && COLORS.some((re) => re.test(colorText))))
  const sameGarment = shape.some((w) => {
    const garment = garmentOf(w)
    return garment && (text.includes(garment[0]) || garment[1].test(text))
  })

  return (
    (brand && includesWord(text, brand) ? 2 : 0) +
    // 型番が同じなら、ほぼ同じ商品。ハイフンの有無は店によって違う
    (codes.some((c) => includesWord(withoutHyphen(text), withoutHyphen(c))) ? 4 : 0) +
    (pattern ? patternScore(text, pattern) : 0) +
    // 白黒のチェックの「黒」は柄の一部なので、柄の名前がない「ブラック」は色が合ったとみなさない
    (sameColor && !unnamed ? 1 : 0) +
    // 「チェスターコート」とまで書いていない「COAT」も、種類は合っている
    (shape.some((w) => includesWord(text, w)) ? 1.5 : sameGarment ? 1 : 0) -
    (looksPlain ? 1.5 : 0) +
    // 検索語の数によって有利不利が出ないよう、割合にする
    ratio(wordsOf([query.name, ...query.search_keywords]).filter((w) => !counted.has(w))) * 3 +
    // ヒントは本人が知っている名前なので、認識結果とは別に足す
    ratio(wordsOf([query.hint])) * 2
  )
}

/**
 * 同じ服の種類を4回以上並べた、長い題名か。検索に当てるためだけの怪しい販売ページに多い。
 * まともな店でも、長い題名や2〜3回の繰り返しはあるので、両方がそろったときだけにする
 */
function isStuffed(title: string): boolean {
  if ([...title].length < 80) return false
  const text = fold(title)
  return GARMENTS.some(([ja, en]) =>
    [new RegExp(ja, 'g'), new RegExp(en, 'g')].some((re) => (text.match(re)?.length ?? 0) >= 4),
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
      // 画像は、どの検索で見つかったものも使う
      const images = [...new Set([...same.found.image_urls, ...found.image_urls])].slice(0, MAX.images)
      same.found = { ...same.found, image_url: images[0] ?? null, image_urls: images }
    }
  }
  const clues = findClues(query)
  return [...merged.values()]
    .map(({ found, hits, rank }) => ({
      found,
      score:
        textScore(found.title, query, clues) +
        // 知っている店（楽天市場など）では、語を並べた題名もふつうなので下げない
        (found.shop ? 1 : isStuffed(found.title) ? -3 : 0) +
        (found.image_url ? 1.5 : 0) +
        (hits - 1) +
        1 / (rank + 1),
    }))
    .sort((a, b) => b.score - a.score) // 同点なら、先の検索で見つかったものが前
    .map(({ found }) => found)
}
