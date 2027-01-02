// 要求の検査・回数の確認・Tavily の検索の呼び出し。写真との見比べは rerank.ts。
// 構成と失敗の扱いは recognize-item に合わせてある。関数ごとに単独でデプロイするので、
// 共通の処理も、ほかの関数から読み込まずにここに置く。

import { MAX_BASE64, parseImage, rerank, type Image } from './rerank.ts'
import {
  buildSearchPlans,
  MAX,
  MEDIA_DOMAINS,
  mergeResults,
  parseQuery,
  readResults,
  toCandidate,
  type Candidate,
  type ProductQuery,
  type SearchPlan,
} from './search.ts'

export type Config = {
  supabaseUrl: string
  anonKey: string
  /** 空文字なら、キーなしで使う */
  tavilyKey: string
  /** 空文字なら、写真と見比べずに、検索結果の順で返す */
  geminiKey: string
  /** rerankModel が使えないときの代わり */
  model: string
  /** 写真と候補を見比べるモデル。細かい違いを見分けるため、強いものを使う */
  rerankModel: string
  /** AI認識と合わせた、1人1日の回数 */
  dailyLimit: number
}
export type Deps = {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** やり直す前の待ち。テストで待たずに済むように差し替えられる */
  sleep?: (ms: number) => Promise<void>
  config: Config
}

export const DEFAULTS = {
  /** model と dailyLimit は、recognize-item と同じ値にする */
  model: 'gemini-3.8-flash',
  rerankModel: 'gemini-3.8-flash',
  dailyLimit: 20,
}

export const LIMITS = {
  /** 検索と、写真との見比べにかけてよい時間。やり直しと待ちも含めた合計 */
  timeoutMs: 45_000,
  /** そのうち、検索1回の呼び出しにかけてよい時間。やり直しても、見比べる時間が残る長さにする */
  attemptTimeoutMs: 15_000,
  retryDelayMs: 1000,
  /** 残り時間がこれより短ければ、やり直さない */
  minRetryMs: 8000,
  supabaseTimeoutMs: 5000,
  /**
   * 要求の本文の大きさ。手がかりは、バイト数でもこの 32,000 よりずっと短い。写真は上限の2倍まで
   * 受け取る。少し大きいだけの写真なら、全体を断らずに、写真なしで検索を続けるため
   */
  maxBody: 32_000 + MAX_BASE64 * 2,
}

const ENDPOINT = 'https://api.tavily.com/search'
/**
 * 検索1回で受け取る件数。一覧やSNSを除くと減り、柄の違う商品も混ざるので、多めに取る。
 * 使うクレジットは件数によらず同じなので、Tavily の上限まで受け取る
 */
const MAX_RESULTS = 20

const ALLOWED_ORIGIN = /^(?:https:\/\/ka1se1\.github\.io|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/

/** 利用者に見せてよい文言だけを持つエラー */
export class FindError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

/** 0 は「使わせない」。数として読めなければ既定値にする */
export function parseLimit(value: string | undefined): number {
  return value && /^\s*\d{1,6}\s*$/.test(value) ? Number(value) : DEFAULTS.dailyLimit
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin && ALLOWED_ORIGIN.test(origin) && { 'Access-Control-Allow-Origin': origin }),
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    // supabase-js が送るヘッダー（@supabase/supabase-js/cors と同じ）
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    'Access-Control-Max-Age': '3600',
  }
}

type Auth = { Authorization: string; apikey: string }

/** ログイン中の利用者として有効なトークンか */
async function verifyUser(auth: Auth, { fetch, config }: Deps): Promise<boolean> {
  const res = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
    headers: auth,
    signal: AbortSignal.timeout(LIMITS.supabaseTimeoutMs),
  })
  if (!res.ok) {
    await res.body?.cancel()
    return false
  }
  const user: { id?: unknown; is_anonymous?: unknown } = await res.json()
  return typeof user.id === 'string' && user.is_anonymous !== true
}

/** 今日の1回分を、AI認識と同じ枠で数える */
async function claimUsage(auth: Auth, { fetch, config }: Deps): Promise<void> {
  // 数えられないときは断る。通してしまうと、上限が効かないまま使われうる
  const unavailable = () =>
    new FindError(
      'usage_unavailable',
      '利用回数を確認できませんでした。時間をおいてお試しください。',
      503,
    )
  let row: { allowed?: unknown } | undefined
  try {
    const res = await fetch(`${config.supabaseUrl}/rest/v1/rpc/claim_ai_recognition`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_limit: config.dailyLimit }),
      signal: AbortSignal.timeout(LIMITS.supabaseTimeoutMs),
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`HTTP ${res.status}`)
    }
    const body: unknown = await res.json()
    row = Array.isArray(body) ? body[0] : undefined
  } catch (e) {
    console.error('find-product: claim', e instanceof Error ? e.message : 'unknown')
    throw unavailable()
  }
  if (typeof row?.allowed !== 'boolean') throw unavailable()
  if (!row.allowed) {
    throw new FindError(
      'rate_limited',
      `AI認識と商品候補の検索は、合わせて1日${config.dailyLimit}回までです。明日またお試しください。`,
      429,
    )
  }
}

/** Tavily の失敗を、利用者に見せてよい文言に置き換える。code は recognize-item とそろえる */
function searchFailure(status: number): FindError {
  // 429 は回数制限。432・433 は契約の枠切れに使われる番号
  if ([429, 432, 433].includes(status)) {
    return new FindError(
      'ai_rate_limited',
      '検索サービスの利用上限に達しました。時間をおいてお試しください。',
      429,
    )
  }
  if (status === 401 || status === 403) {
    return new FindError(
      'ai_config',
      '商品候補の検索の設定に問題があり、利用できませんでした。管理者は検索用のAPIキーを確認してください。',
      502,
    )
  }
  return new FindError(
    'ai_unavailable',
    '検索サービスが混み合っているか、停止しています。時間をおいてお試しください。',
    502,
  )
}

/** ログに残すエラーの説明の長さ（文字数） */
const MAX_LOG = 300

/**
 * Tavily のエラー応答から、説明の文だけをログ用に取り出す。置き場所は detail.error・detail・
 * error・message のどれか。送った内容やキーが引用されうるので、キーと、ASCII以外の文字
 * （手がかりの多くは日本語。Tavily の説明は英語）を伏せてから切り詰める
 */
function describeError(raw: string, key: string): string {
  let text: unknown
  try {
    const body = JSON.parse(raw)
    text = [body?.detail?.error, body?.detail, body?.error, body?.message].find((v) => typeof v === 'string')
  } catch {
    // 下で「読み取れない」とする
  }
  if (typeof text !== 'string') return 'error=unreadable'
  const safe = (key ? text.replaceAll(key, '[key]') : text)
    .replace(/tvly-[\w-]+/g, '[key]')
    .replace(/[^\x20-\x7e\s]+/g, '[…]')
    .replace(/\s+/g, ' ')
    .trim()
  return `message=${safe.length > MAX_LOG ? `${safe.slice(0, MAX_LOG)}…` : safe}`
}

/** 少し待てば通りうる失敗。429 はすぐには戻らないので、やり直さない */
const RETRYABLE_STATUS = new Set([500, 502, 503, 504])

type Attempt = { body: unknown } | { error: FindError; retryable: boolean }

/** Tavily を1回呼ぶ。label は、何回目かをログに残すためのもの */
async function callTavily(
  plan: SearchPlan,
  label: string,
  signal: AbortSignal,
  { fetch, config }: Deps,
): Promise<Attempt> {
  const log = `mode=${config.tavilyKey ? 'key' : 'keyless'} attempt=${label}`
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        ...(config.tavilyKey
          ? { Authorization: `Bearer ${config.tavilyKey}` }
          : { 'X-Tavily-Access-Mode': 'keyless' }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: plan.text,
        topic: 'general', // country は general のときだけ使える
        country: 'japan',
        search_depth: 'basic', // 消費の少ないほう
        max_results: MAX_RESULTS,
        include_images: true, // 各ページの画像のURL。import-url が断られる店でも写真を出すため
        exclude_domains: MEDIA_DOMAINS, // 記事に、20件の枠を使わせない
        // 絞らない検索には付けない。ブランドの公式サイトも拾うため
        ...(plan.includeDomains && { include_domains: plan.includeDomains }),
      }),
      signal,
    })
    if (!res.ok) {
      // 本文を読めなくても、状態の番号による区別は変えない
      const detail = describeError(await res.text().catch(() => ''), config.tavilyKey)
      console.error('find-product: tavily HTTP', res.status, log, detail)
      return { error: searchFailure(res.status), retryable: RETRYABLE_STATUS.has(res.status) }
    }
    const raw = await res.text()
    console.log('find-product: tavily HTTP', res.status, log)
    try {
      return { body: JSON.parse(raw) }
    } catch {
      return { body: null }
    }
  } catch (e) {
    const name = e instanceof Error ? e.name : 'unknown'
    console.error('find-product: tavily', name, log)
    return {
      error:
        name === 'TimeoutError' || name === 'AbortError'
          ? new FindError('timeout', '時間内に検索が終わりませんでした。もう一度お試しください。', 504)
          : new FindError('ai_unavailable', '検索サービスに接続できませんでした。時間をおいてお試しください。', 502),
      retryable: true,
    }
  }
}

type SearchResult = NonNullable<ReturnType<typeof readResults>>

/** 1件分の検索をする。一時的な失敗なら、少し待って1回だけやり直す */
async function search(
  plan: SearchPlan,
  label: string,
  deps: Deps,
  deadline: number,
): Promise<SearchResult> {
  const { sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = deps
  const attemptSignal = () =>
    AbortSignal.timeout(Math.min(LIMITS.attemptTimeoutMs, deadline - Date.now()))
  let result = await callTavily(plan, `1/2 query=${label}`, attemptSignal(), deps)
  if (
    'error' in result &&
    result.retryable &&
    deadline - Date.now() - LIMITS.retryDelayMs >= LIMITS.minRetryMs
  ) {
    await sleep(LIMITS.retryDelayMs)
    result = await callTavily(plan, `2/2 query=${label}`, attemptSignal(), deps)
  }
  if ('error' in result) throw result.error
  const results = readResults(result.body)
  if (!results) {
    throw new FindError('bad_response', '検索の結果を読み取れませんでした。もう一度お試しください。', 502)
  }
  return results
}

async function findProducts(
  query: ProductQuery,
  image: Image | null,
  deps: Deps,
  timeoutMs: number,
): Promise<{ candidates: Candidate[]; search_suggestions: string[] }> {
  const deadline = Date.now() + timeoutMs
  const plans = buildSearchPlans(query)
  const settled = await Promise.allSettled(
    plans.map((plan, i) => search(plan, `${i + 1}/${plans.length}`, deps, deadline)),
  )
  const results = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []))
  // 1つでも成功していれば続ける。すべて失敗したら、いちばん的を絞った1件目の理由を伝える
  const [first] = settled
  if (results.length === 0 && first.status === 'rejected') throw first.reason

  const merged = mergeResults(results.map((r) => r.candidates), query)
  const ranked = image && (await rerank(image, merged, deps, deadline, query.hint))
  const candidates = (ranked ?? merged.map((f) => toCandidate(f, null))).slice(0, MAX.candidates)
  // 候補が出ないときに、検索で見つからないのか、商品ページでないと見て捨てたのかを見分ける。
  // kept は重複を除いた数、compared は返す候補のうち写真と見比べた数
  const found = results.reduce((sum, r) => sum + r.found, 0)
  const compared = candidates.filter((c) => c.similarity !== null).length
  console.log(
    `find-product: queries=${results.length}/${plans.length} found=${found} kept=${merged.length} returned=${candidates.length} compared=${compared}`,
  )
  // Search Suggestions は Google検索を使うときだけのもの。画面との取り決めを変えないよう、空で返す
  return { candidates, search_suggestions: [] }
}

export async function handle(req: Request, deps: Deps, timeoutMs = LIMITS.timeoutMs): Promise<Response> {
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)
  const fail = (e: FindError) =>
    Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers })

  if (origin && !ALLOWED_ORIGIN.test(origin)) {
    return fail(new FindError('forbidden_origin', 'このサイトからは利用できません。', 403))
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') {
    return fail(new FindError('method_not_allowed', 'POST で呼び出してください。', 405))
  }

  try {
    const auth: Auth = {
      Authorization: req.headers.get('authorization') ?? '',
      apikey: req.headers.get('apikey') ?? deps.config.anonKey,
    }
    if (!/^Bearer\s+\S+$/i.test(auth.Authorization) || !(await verifyUser(auth, deps))) {
      throw new FindError('unauthorized', 'ログインし直してから、もう一度お試しください。', 401)
    }
    // 入力に問題がないと分かってから数える。使えなかった分で回数を減らさないため
    const invalid = () =>
      new FindError('invalid_query', '検索の手がかりを受け取れませんでした。認識からやり直してください。', 400)
    // 本文を読み込む前に、明らかに大きすぎるものを断る
    if (Number(req.headers.get('content-length')) > LIMITS.maxBody) throw invalid()
    const raw = await req.text()
    if (raw.length > LIMITS.maxBody) throw invalid()
    let body: unknown = null
    try {
      body = JSON.parse(raw)
    } catch {
      // 下で断る
    }
    const query = parseQuery(body)
    if (!query) throw invalid()

    const image = parseImage(body)

    // 検索の回数や、写真と見比べたかどうかにかかわらず、1回分だけ数える
    await claimUsage(auth, deps)
    return Response.json(await findProducts(query, image, deps, timeoutMs), { headers })
  } catch (e) {
    if (e instanceof FindError) return fail(e)
    // 内部の事情が分かる文言は返さず、ログにだけ残す
    console.error('find-product:', e instanceof Error ? e.name : 'unknown')
    return fail(new FindError('failed', '商品候補を検索できませんでした。時間をおいてお試しください。', 502))
  }
}
